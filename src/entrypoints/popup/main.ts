import { command, type Session } from "../../core/protocol";
import { webOrigin, permissionPattern } from "../../core/urls";
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const select = $<HTMLSelectElement>("sessions");
let state: {
    active?: Session;
    sessions: Session[];
    observedOrigins?: string[];
  } = { sessions: [] },
  tab: chrome.tabs.Tab | undefined;
const current = () => state.sessions.find((s) => s.id === select.value);
function show() {
  const s = current();
  $("stats").textContent = s
    ? s.origin +
      " · " +
      s.status +
      " · " +
      s.count +
      " qeyd · " +
      s.assetCount +
      " fayl · itkilər " +
      JSON.stringify(s.losses)
    : "Sessiya yoxdur.";
  for (const id of ["json", "zip", "delete"])
    $<HTMLButtonElement>(id).disabled = s?.status !== "completed";
}
async function refresh() {
  state = await command({ type: "state" });
  const selected = select.value;
  select.replaceChildren(
    ...state.sessions.map(
      (s) =>
        new Option(
          s.origin + " · " + new Date(s.created).toLocaleTimeString(),
          s.id,
        ),
    ),
  );
  if (state.sessions.some((s) => s.id === selected)) select.value = selected;
  $<HTMLButtonElement>("start").disabled = Boolean(state.active);
  for (const id of ["snap", "stop", "allow"])
    $<HTMLButtonElement>(id).disabled = !state.active;
  $("detected").textContent =
    (state.observedOrigins ?? []).join(" · ") ||
    "Əlavə origin müşahidə edilməyib.";
  $<HTMLButtonElement>("allow-detected").disabled =
    !state.active || !state.observedOrigins?.length;
  show();
}
function click(id: string, fn: () => Promise<void>) {
  $(id).addEventListener("click", async () => {
    try {
      await fn();
      await refresh();
    } catch (e) {
      $("status").textContent = String(e);
    }
  });
}
click("start", async () => {
  if (!tab?.id || !tab.url) throw Error("Sayt tabını açın.");
  const origin = webOrigin(tab.url);
  if (
    await chrome.permissions.request({ origins: [permissionPattern(origin)] })
  )
    await command({
      type: "start",
      origin,
      tab: tab.id,
      staticContent: $<HTMLInputElement>("static").checked,
      deepCapture: $<HTMLInputElement>("deep").checked,
    });
});
click("allow", async () => {
  const input = $<HTMLInputElement>("origin").value.trim();
  const origin = webOrigin(input);
  if (origin !== input) throw Error("Dəqiq origin daxil edin.");
  if (
    state.active &&
    (await chrome.permissions.request({ origins: [permissionPattern(origin)] }))
  )
    await command({ type: "allow", session: state.active.id, origin });
});
click("allow-detected", async () => {
  const origins = state.observedOrigins ?? [];
  if (!state.active || !origins.length) return;
  if (
    await chrome.permissions.request({
      origins: [...new Set(origins.map(permissionPattern))],
    })
  ) {
    for (const origin of origins)
      await command({ type: "allow", session: state.active.id, origin });
    $("status").textContent =
      "Əlavə originlər aktivdir. Onların ilkin resurslarını toplamaq üçün səhifəni yeniləyin.";
  }
});
click("snap", async () => {
  if (state.active)
    await command({ type: "snapshot", session: state.active.id });
});
click("stop", async () => {
  if (state.active) await command({ type: "stop", session: state.active.id });
});
click("delete", async () => {
  const s = current();
  if (s && confirm("Sessiya silinsin?"))
    await command({ type: "delete", session: s.id });
});
for (const kind of ["json", "zip"] as const)
  click(kind, async () => {
    const s = current();
    if (!s) return;
    const url = new URL(chrome.runtime.getURL("export.html"));
    url.searchParams.set("session", s.id);
    url.searchParams.set("format", kind);
    await chrome.tabs.create({ url: url.href });
  });
select.onchange = show;
click("refresh", async () => {});
async function init() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await refresh();
}
void init().catch((e) => {
  $("status").textContent = String(e);
});
