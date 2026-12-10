import { command, type Session } from "../../core/protocol";
import { recordPage } from "../../storage/database";
import { cleanTemporaryExports } from "../../export/temporary";
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = get<HTMLSelectElement>("session"), status = get("status"), container = get("records");
let after = -1, lastStart = -1, sessions: Session[] = [];
let search: AbortController | undefined;
async function storageUsage() {
  const estimate = await navigator.storage.estimate();
  get("storage").textContent = `Extension yaddaşı (təxmini): ${((estimate.usage ?? 0) / 1048576).toFixed(1)} MiB. Disk boşluğu bu göstəricidən müəyyən edilmir.`;
}
async function load(reset = false) {
  search?.abort();
  const controller = new AbortController(); search = controller;
  if (reset) after = -1;
  const id = select.value;
  if (!id) {
    container.replaceChildren(); get("metrics").textContent = "";
    status.textContent = "Saxlanmış sessiya yoxdur.";
    await storageUsage(); return;
  }
  const buttons = [...document.querySelectorAll("button")]; buttons.forEach((b) => { b.disabled = true; });
  get<HTMLButtonElement>("cancel").disabled = false;
  try {
    const tab = get<HTMLInputElement>("tab").value, query = get<HTMLInputElement>("query").value.toLocaleLowerCase();
    const rows = [];
    lastStart = after;
    let scanned = 0;
    while (rows.length < 100) {
      const page = await recordPage(id, after);
      if (controller.signal.aborted) return;
      if (!page.length) break;
      for (const row of page) {
        after = row.id!; scanned++;
        if ((!tab || row.tab === Number(tab)) && (!query || JSON.stringify(row).toLocaleLowerCase().includes(query))) rows.push(row);
        if (rows.length === 100) break;
      }
      status.textContent = `${scanned} qeyd yoxlanıldı · ${rows.length} uyğun nəticə`;
      if (page.length < 100) break;
    }
    container.replaceChildren();
    let shown = 0;
    for (const row of rows) {
      const item = document.createElement("article"), details = document.createElement("details"), title = document.createElement("summary"), body = document.createElement("pre");
      title.textContent = `${row.id} · Tab ${row.tab ?? "—"} · ${row.event.kind} · ${new Date(row.at).toLocaleString("az-AZ")}`;
      body.textContent = JSON.stringify(row, null, 2);
      details.append(title, body); item.append(details); container.append(item); shown++;
    }
    status.textContent = `${scanned} qeyd yoxlanıldı · ${shown} göstərilir. ${rows.length ? "Son baxılan qeyd: " + after : "Uyğun qeyd yoxdur."}`;
    const s = sessions.find((s) => s.id === id);
    get("metrics").textContent = s ? `${s.count.toLocaleString()} qeyd · ${s.assetCount.toLocaleString()} fayl · ${(s.assetBytes / 1048576).toFixed(1)} MiB · ${s.status === "completed" ? "Sessiya bitib; əhatə diagnostic qeydlərindədir" : "Toplama davam edir"}` : "";
    await storageUsage();
  } finally { if (search === controller) { buttons.forEach((b) => { b.disabled = false; }); get<HTMLButtonElement>("cancel").disabled = true; } }
}
async function refresh() {
  const selected = select.value;
  const state = await command<{ sessions: Session[] }>({ type: "state", includeObservedOrigins: false }); sessions = state.sessions;
  select.replaceChildren(...sessions.map((s) => new Option(new Date(s.created).toLocaleString("az-AZ") + " · " +
    (s.deleteRequested ? "Silinir · " : "") + s.origin, s.id)));
  if (sessions.some((s) => s.id === selected)) select.value = selected;
  after = select.value === selected ? lastStart : -1; await load();
}
function run(work: () => Promise<void>) { void work().catch((error) => { status.textContent = String(error); }); }
get("first").onclick = () => run(() => load(true)); get("next").onclick = () => run(() => load());
get("refresh").onclick = () => run(refresh); select.onchange = () => { lastStart = -1; run(() => load(true)); };
get("cleanup").onclick = () => run(async () => {
  const button = get<HTMLButtonElement>("cleanup"); button.disabled = true;
  try {
    const result = await cleanTemporaryExports();
    status.textContent = `${result.removed} müvəqqəti ixrac silindi; ${result.busy} açıq ixrac saxlanıldı.` +
      (result.errors.length ? " Təmizlənmə tamamlanmadı: " + result.errors.join("; ") : "");
    await storageUsage();
  } finally { button.disabled = false; }
});
get("cancel").onclick = () => { search?.abort(); status.textContent = "Axtarış dayandırıldı; Növbəti düyməsi ilə davam edin."; };
for (const id of ["query", "tab"]) get<HTMLInputElement>(id).onchange = () => run(() => load(true));
run(refresh);
