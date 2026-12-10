import { command, VERSION, type Session, type CapturePolicy } from "../../core/protocol";
import { webOrigin, permissionPattern } from "../../core/urls";
import { allWebPatterns } from "../../core/capture-scope";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);
const select = $<HTMLSelectElement>("sessions");
const preferenceKey = "catcher-popup-preferences";
type Preferences = { deepCapture: boolean; staticContent: boolean; policy?: CapturePolicy };
type PanelState = { active?: Session; sessions: Session[]; observedOrigins?: string[] };
let preferences: Preferences = { deepCapture: true, staticContent: false };
let state: PanelState = { sessions: [] };
let tab: chrome.tabs.Tab | undefined;
let ready = false, fresh = false, busy = "", selectedSession = "", optionSignature = "", diagnosticSignature = "";
let revision = 0;
let pendingOptions: Preferences | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
const number = new Intl.NumberFormat("az-AZ", { maximumFractionDigits: 1 });
const statuses = { active: "Toplanır", stopping: "Dayandırılır", completed: "Tamamlandı" };
const current = () => state.sessions.find((s) => s.id === selectedSession);
const mode = (s: { deepCapture?: boolean }) => s.deepCapture ? "Dərin toplama" : "İnventar rejimi";
const readPreferences = (value: unknown): Preferences => {
  const saved = value as Partial<Preferences> | null | undefined;
  const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
  return { deepCapture: saved?.deepCapture !== false, staticContent: saved?.staticContent === true,
    policy: { maxDurationMs: positive(saved?.policy?.maxDurationMs), maxBytes: positive(saved?.policy?.maxBytes),
      largeResponses: saved?.policy?.largeResponses === "bounded" ? "bounded" : "stream" } };
};
function siteName(url?: string) {
  try { return new URL(url!).host; } catch { return ""; }
}
function siteAvailable() { return Boolean(tab?.id && /^https?:\/\//.test(tab.url ?? "")); }
function bytes(value: number) {
  return value >= 1024 * 1024 ? number.format(value / (1024 * 1024)) + " MB"
    : value >= 1024 ? number.format(value / 1024) + " KB" : value + " B";
}
function sessionTime(timestamp: number) {
  const date = new Date(timestamp), pad = (value: number) => String(value).padStart(2, "0");
  return pad(date.getDate()) + "." + pad(date.getMonth() + 1) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}
function message(text: string, kind = "success", source = "action") {
  const element = $("status");
  element.textContent = text;
  element.hidden = !text;
  element.dataset.kind = kind;
  element.dataset.source = source;
}
$("version").textContent = "v" + VERSION;
const explanations: Record<string, string> = {
  "cdp-DOMStorage-enable-unavailable": "Köhnə versiya Chrome-un dəstəkləmədiyi yaddaş əmrini çağırıb. Yeni versiyada yeni sessiya başladın; saxlanmış sessiya dəyişmir.",
  "renderer-resource-unavailable": "Resurs məzmunu brauzerdən oxunmayıb. Say uğursuz cəhdləri göstərir; həmin fayl başqa toplama yolu ilə saxlanmış ola bilər. Sessiyaya başladıqdan sonra səhifəni yeniləyin.",
  "runtime-state-partial": "JavaScript vəziyyəti qismən saxlanıb. Ölçü/vaxt limitləri və icra edilməyən getter, proxy və qapalı obyektlər tam oxunuşa mane ola bilər.",
  "storage-budget": "Sayt yaddaşının bir hissəsi ölçü, qeyd sayı və ya vaxt həddinə görə saxlanmayıb. Detallarda Truncated işarələri var.",
  "source-map-unavailable": "Saytın göstərdiyi source map oxunmayıb. Fayl serverdə olmaya və ya əlçatmaz ola bilər; bu, JavaScript faylının da itməsi demək deyil.",
  "native-storage-nonliteral": "Yaddaş əmrinə obyekt arqumenti verilib. Sayt kodunu ikinci dəfə icra etməmək üçün bu dəyişiklik yalnız sonrakı snapshot-da saxlanır.",
  "tab-capture-unavailable": "Bir tabın dərin izləyicisinə qoşulmaq mümkün olmayıb. Tab siyahısında səbəb göstərilir; digər tabların toplanması davam edir.",
  "asset-budget": "Sessiyanın fayl sayı və ya həcm həddinə çatılıb. Bu həddən sonrakı məzmunun bir hissəsi saxlanmayıb.",
  "event-limit": "Sessiyanın qeyd həddinə çatılıb; sonrakı hadisələr saxlanmayıb.",
};
function renderCapture() {
  const active = state.active;
  // A running session is authoritative, independently of saved defaults and
  // whichever historical session is selected for export below.
  const options = active ?? pendingOptions ?? preferences;
  const locked = !ready || !fresh || Boolean(active) || Boolean(busy);
  $<HTMLSelectElement>("scope").disabled = locked;
  $("scope").hidden = Boolean(active);
  if (active) $<HTMLSelectElement>("scope").value = active.scope ?? "tab";
  for (const [id, value] of [["duration", options.policy?.maxDurationMs == null ? "" : String(options.policy.maxDurationMs / 60_000)],
    ["budget", options.policy?.maxBytes == null ? "" : String(options.policy.maxBytes / 1048576)],
    ["large-responses", options.policy?.largeResponses ?? "stream"]] as const) {
    const input = $<HTMLInputElement | HTMLSelectElement>(id);
    input.disabled = locked;
    if (document.activeElement !== input) input.value = value;
  }
  for (const [id, enabled] of [["deep", !!options.deepCapture], ["static", options.staticContent]] as const) {
    button(id).setAttribute("aria-checked", String(enabled));
    button(id).disabled = locked;
    button(id).title = active ? "Rejimi dəyişmək üçün aktiv sessiyanı dayandırın." : "";
    $(id + "-state").textContent = ready ? enabled ? "Açıq" : "Bağlı" : "—";
  }
  const badge = $("live-status");
  badge.textContent = !ready ? "Yüklənir" : !fresh ? "Bağlantı yoxdur"
    : busy === "start" ? "Başladılır" : busy === "stop" || active?.status === "stopping" ? "Dayandırılır"
    : active ? "Aktiv sessiya" : "Hazır";
  badge.dataset.state = !ready ? "loading" : !fresh ? "error" : busy === "start" ? "busy"
    : busy === "stop" ? "stopping" : active?.status ?? "idle";
  $("capture-title").textContent = !ready ? "Vəziyyət yoxlanılır…"
    : mode(options) + (active ? " aktivdir" : " seçilib");
  const origin = active?.origin ?? (siteAvailable() ? new URL(tab!.url!).origin : "");
  $("capture-origin").textContent = active && active.scope !== "all-tabs" ? siteName(origin) : "Bütün tablar";
  $("capture-origin").title = origin;
  $("capture-origin").hidden = !active;
  $("capture-hint").textContent = !ready ? "Sessiya və yadda saxlanmış seçimlər oxunur."
    : !fresh ? "Son məlum vəziyyət göstərilir. Yenilə düyməsini seçin."
    : active ? "Paneli bağlamaq toplamanı dayandırmır."
    : !siteAvailable() ? "Başlamaq üçün HTTP/HTTPS sayt tabını açın."
    : "Başlatdıqdan sonra ilkin trafik üçün səhifəni yeniləyin.";
  $("capture-hint").hidden = ready && fresh && (Boolean(active) || siteAvailable());
  $("mode-hint").textContent = !ready ? "Seçimlər yüklənir…"
    : active ? "Aktiv sessiyanın rejimi · sessiya bitənədək sabitdir."
    : "Növbəti sessiya üçün · seçimlər yadda saxlanır.";
  const coverage = active ?? current();
  const tabs = coverage?.tabs ?? [];
  const live = tabs.filter((t) => t.status === "capturing").length;
  const unavailable = tabs.filter((t) => t.status === "unavailable").length;
  const starting = tabs.filter((t) => t.status === "starting").length;
  $("tab-summary").textContent = !coverage ? "Bütün açıq və sonradan açılan tablar"
    : coverage.scope !== "all-tabs" ? "Bu sessiya yalnız başlanğıc tabını əhatə edir"
    : coverage.status === "completed" ? tabs.length + " tab · sessiya tamamlandı"
    : live + " tab izlənir" + (starting ? " · " + starting + " qoşulur" : "") +
      (unavailable ? " · " + unavailable + " əlçatmaz" : "");
  $("tab-hint").textContent = (active?.scope ?? $<HTMLSelectElement>("scope").value) === "all-tabs"
    ? "Bütün pəncərələrdəki HTTP/HTTPS saytları və yeni tablar avtomatik izlənir."
    : "Yalnız seçilmiş tab və icazə verdiyiniz origin-lər izlənir.";
  const tabSignature = JSON.stringify([coverage?.status, tabs]);
  if ($("tab-list").dataset.signature !== tabSignature) {
    $("tab-list").dataset.signature = tabSignature;
    const labels = { starting: "Qoşulur", waiting: "Sayt açılması gözlənilir", capturing: coverage?.status === "completed" ? "Saxlanıb" : "İzlənir", completed: "Saxlanıb", unavailable: "Əlçatmaz", closed: "Bağlanıb · qeydlər saxlanıb" };
    $("tab-list").replaceChildren(...tabs.map((t) => {
      const item = document.createElement("li");
      item.dataset.state = t.status;
      const title = document.createElement("strong"), detail = document.createElement("span");
      title.textContent = t.title || siteName(t.origin) || "Boş / brauzer tabı";
      detail.textContent = (siteName(t.origin) ? siteName(t.origin) + " · " : "") + labels[t.status] + (t.error ? ": " + t.error : "");
      item.title = "Tab " + t.id + (t.window === undefined ? "" : " · Pəncərə " + t.window);
      item.append(title, detail);
      return item;
    }));
  }
  $("origins").hidden = !active || active.scope === "all-tabs";
  const blocked = !ready || !fresh || Boolean(busy);
  button("start").disabled = blocked || Boolean(active) || !siteAvailable();
  for (const id of ["snap", "stop", "allow"])
    button(id).disabled = blocked || active?.status !== "active";
  button("start").textContent = busy === "start" ? "Başladılır…" : "Başlat";
  button("snap").textContent = busy === "snap" ? "Saxlanır…" : "Snapshot";
  button("stop").textContent = busy === "stop" || active?.status === "stopping" ? "Dayandırılır…" : "Dayandır";
  const detected = state.observedOrigins ?? [];
  $("detected").textContent = detected.join(" · ") || (active ? "Əlavə origin müşahidə edilməyib." : "İcazələr aktiv sessiyaya əlavə edilir.");
  $("origins-summary").textContent = "Əlavə sayt icazələri" + (detected.length ? " · " + detected.length + " aşkarlandı" : "");
  button("allow-detected").disabled = blocked || active?.status !== "active" || !detected.length;
}
function renderSessions() {
  if (!state.sessions.some((s) => s.id === selectedSession))
    selectedSession = state.active?.id ?? state.sessions[0]?.id ?? "";
  // Replacing options on each live counter update closes an open native select.
  const signature = JSON.stringify(state.sessions.map((s) => [s.id, s.status, !!s.deleteRequested]));
  if (signature !== optionSignature) {
    optionSignature = signature;
    select.replaceChildren(...(state.sessions.length ? state.sessions.map((s) => new Option(
      (s.scope === "all-tabs" ? "Bütün tablar" : siteName(s.origin)) + " · " + sessionTime(s.created) +
      (s.deleteRequested ? " · Silinir" : s.status !== "completed" ? " · " + statuses[s.status] : ""), s.id,
    )) : [new Option("Saxlanmış sessiya yoxdur", "")]));
  }
  select.value = selectedSession;
  select.disabled = !ready || !state.sessions.length;
  const s = current();
  $("stats").textContent = !ready ? "Sessiyalar yüklənir…" : s ? statuses[s.status] +
    (s.stopReason === "duration" ? " · Vaxt büdcəsi" : s.stopReason === "content-budget" ? " · Məzmun büdcəsi" : "") : "İlk sessiyanı yuxarıdan başladın.";
  $("stats").title = s?.origin ?? "";
  $("session-mode").hidden = !s;
  $("session-mode").textContent = s ? mode(s) + " · Statik resurslar: " + (s.staticContent ? "Açıq" : "Bağlı") : "";
  $("metrics").hidden = !s;
  $("record-count").textContent = number.format(s?.count ?? 0);
  $("file-count").textContent = number.format(s?.assetCount ?? 0);
  $("byte-count").textContent = bytes(s?.assetBytes ?? 0);
  for (const id of ["json", "zip", "delete"])
    button(id).disabled = !ready || !fresh || Boolean(busy) || s?.status !== "completed" || (id !== "delete" && !!s?.deleteRequested);
  button("delete").textContent = s?.deleteRequested ? s.deletion?.error ? "Silinməni davam et" : "Silinir…" : "Sil";
  if (s?.deleteRequested) {
    button("delete").disabled = Boolean(!s.deletion?.error || !ready || !fresh || busy);
    $("stats").textContent = s.deletion?.error
      ? "Silinmə dayandı: " + s.deletion.error + ". Yenidən davam etdirə bilərsiniz."
      : `Silinir: ${number.format(s.deletion?.records ?? 0)} qeyd · ${number.format(s.deletion?.files ?? 0)} fayl. Paneli bağlaya bilərsiniz.`;
  }
  $("export-hint").hidden = !s || s.status === "completed";
  const losses = Object.entries(s?.losses ?? {}).filter(([, count]) => count > 0);
  const diagnostics = JSON.stringify([s?.id, losses]);
  if (diagnostics === diagnosticSignature) return;
  diagnosticSignature = diagnostics;
  $("diagnostics").hidden = !losses.length;
  $("diagnostics-summary").textContent = losses.length + " növ toplama xəbərdarlığı · izahı göstər";
  $("diagnostics-list").replaceChildren(...losses.map(([code, count]) => {
    const item = document.createElement("li"), label = document.createElement("code"), explanation = document.createElement("span");
    label.textContent = code + " · " + count;
    explanation.textContent = explanations[code] ?? "Bu hissə tam toplanmayıb. Səbəb və mövcud detallar ixracın diaqnostika qeydlərində saxlanır.";
    item.append(label, explanation);
    return item;
  }));
}
function render() {
  document.body.dataset.ready = String(ready);
  $("panel").setAttribute("aria-busy", String(!ready || Boolean(busy)));
  button("refresh").disabled = Boolean(busy);
  renderCapture();
  renderSessions();
}
async function refresh(includeObservedOrigins = false) {
  const request = ++revision;
  try {
    const failure = (await chrome.storage.local.get("catcher-storage-failure"))["catcher-storage-failure"] as { message?: string } | undefined;
    if (failure?.message) message(failure.message, "error", "storage");
    const next = await command<PanelState>({ type: "state", includeObservedOrigins });
    if (request !== revision) return;
    next.observedOrigins ??= next.active?.id === state.active?.id ? state.observedOrigins ?? [] : [];
    state = next;
    fresh = true;
    if ($("status").dataset.source === "connection") message("");
    render();
  } catch (error) {
    if (request !== revision) return;
    fresh = false;
    render();
    throw error;
  }
}
function click(id: string, action: () => Promise<void>) {
  $(id).addEventListener("click", async () => {
    if (busy || !ready && id !== "refresh") return;
    busy = id;
    revision++; // Invalidate a poll that started before this action.
    message("");
    render();
    try {
      await action();
      if (id !== "refresh") await refresh(true);
    } catch (error) {
      message(String(error).replace(/^Error:\s*/, ""), "error");
    } finally {
      busy = "";
      pendingOptions = undefined;
      render();
    }
  });
}
for (const [id, key] of [["deep", "deepCapture"], ["static", "staticContent"]] as const) {
  click(id, async () => {
    if (state.active) return;
    const next = { ...preferences, [key]: !preferences[key] };
    // Commit before reporting the choice as saved. No capture flags are inferred
    // from DOM controls, which are recreated whenever the popup reopens.
    await chrome.storage.local.set({ [preferenceKey]: next });
    preferences = next;
  });
}
function readPolicy(): CapturePolicy {
  const value = (id: string, unit: number) => {
    const text = $<HTMLInputElement>(id).value.trim();
    if (!text) return null;
    const number = Number(text) * unit;
    if (!Number.isSafeInteger(number) || number <= 0) throw Error("Büdcə müsbət ədəd olmalıdır; hədd qoymamaq üçün boş saxlayın.");
    return number;
  };
  return { maxDurationMs: value("duration", 60_000), maxBytes: value("budget", 1048576),
    largeResponses: $<HTMLSelectElement>("large-responses").value === "bounded" ? "bounded" : "stream" };
}
for (const id of ["duration", "budget", "large-responses"]) $(id).addEventListener("change", () => {
  if (state.active) return;
  const next = { ...preferences };
  try { next.policy = readPolicy(); } catch (error) { message(String(error).replace(/^Error:\s*/, ""), "error"); return; }
  void chrome.storage.local.set({ [preferenceKey]: next }).then(() => { preferences = next; }, (error) => message(String(error), "error"));
});
$("scope").addEventListener("change", renderCapture);
click("start", async () => {
  if (!siteAvailable()) throw Error("Toplama üçün sayt tabını açın.");
  const origin = webOrigin(tab!.url!);
  pendingOptions = { ...preferences, policy: readPolicy() };
  const scope = $<HTMLSelectElement>("scope").value === "tab" ? "tab" : "all-tabs";
  renderCapture();
  // Request immediately inside the click gesture, before any storage/message await.
  if (!await chrome.permissions.request({ origins: scope === "all-tabs" ? allWebPatterns : [permissionPattern(origin)] }))
    throw Error("Sayt icazəsi verilmədi. Toplama başlamadı.");
  const session = await command<Session>({ type: "start", origin, tab: tab!.id!, scope, ...pendingOptions });
  state.active = session;
  state.sessions = [session, ...state.sessions.filter((s) => s.id !== session.id)];
  selectedSession = session.id;
});
click("allow", async () => {
  const input = $<HTMLInputElement>("origin").value.trim();
  const origin = webOrigin(input);
  if (origin !== input) throw Error("Dəqiq origin daxil edin: məsələn, https://cdn.example");
  if (state.active && await chrome.permissions.request({ origins: [permissionPattern(origin)] })) {
    await command({ type: "allow", session: state.active.id, origin });
    $("origin").focus();
    $<HTMLInputElement>("origin").value = "";
    message("İcazə əlavə edildi. İlkin resurslar üçün sayt səhifəsini yeniləyin.");
  }
});
click("allow-detected", async () => {
  const origins = state.observedOrigins ?? [];
  if (!state.active || !origins.length) return;
  if (await chrome.permissions.request({ origins: [...new Set(origins.map(permissionPattern))] })) {
    for (const origin of origins) await command({ type: "allow", session: state.active.id, origin });
    message("Əlavə sayt icazələri aktivdir. İlkin resurslar üçün sayt səhifəsini yeniləyin.");
  }
});
click("snap", async () => {
  if (state.active) {
    await command({ type: "snapshot", session: state.active.id });
    message("Snapshot saxlandı. Toplama davam edir.");
  }
});
click("stop", async () => {
  if (state.active) {
    const finished = await command<Session>({ type: "stop", session: state.active.id });
    state.active = undefined;
    state.sessions = state.sessions.map((s) => s.id === finished.id ? finished : s);
    selectedSession = finished.id;
  }
});
click("delete", async () => {
  const s = current();
  if (s && (s.deleteRequested || confirm("Bu sessiya və əlavədə saxlanmış faylları silinsin? Yüklədiyiniz ZIP/JSON faylları kompüterdə qalacaq."))) {
    await command({ type: "delete", session: s.id });
    message("Silinmə başladıldı. Paneli bağlasanız da davam edəcək.");
  }
});
for (const kind of ["json", "zip"] as const) click(kind, async () => {
  const s = current();
  if (!s || s.status !== "completed") return;
  const url = new URL(chrome.runtime.getURL("export.html"));
  url.searchParams.set("session", s.id);
  url.searchParams.set("format", kind);
  await chrome.tabs.create({ url: url.href });
});
select.addEventListener("change", () => { selectedSession = select.value; renderSessions(); renderCapture(); });
click("refresh", async () => { if (ready) await refresh(true); else await init(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[preferenceKey]) return;
  preferences = readPreferences(changes[preferenceKey].newValue);
  if (ready) renderCapture();
});
async function init() {
  const [tabs, saved] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.storage.local.get(preferenceKey),
  ]);
  tab = tabs[0];
  preferences = readPreferences(saved[preferenceKey]);
  await refresh(true);
  ready = true;
  render();
}
async function poll() {
  try {
    // Counters/status need no event scan. Full origin discovery remains on open,
    // explicit refresh and capture actions, avoiding a history scan every tick.
    if (ready && !busy) await refresh();
  } catch {
    message("Sessiyanın vəziyyəti yenilənmədi. Yenidən qoşulma gözlənilir.", "error", "connection");
  } finally { pollTimer = setTimeout(() => void poll(), 2000); }
}
window.addEventListener("pagehide", () => { clearTimeout(pollTimer); revision++; });
void init().catch((error) => {
  message("Panel açıla bilmədi. Yenilə düyməsi ilə təkrar yoxlayın. " + String(error).replace(/^Error:\s*/, ""), "error");
}).finally(() => { pollTimer = setTimeout(() => void poll(), 2000); });
