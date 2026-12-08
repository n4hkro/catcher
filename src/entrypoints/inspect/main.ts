import { command, type Session } from "../../core/protocol";
import { recordPage } from "../../storage/database";
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = get<HTMLSelectElement>("session"), status = get("status"), container = get("records");
let after = -1, lastStart = -1, sessions: Session[] = [];
async function load(reset = false) {
  if (reset) after = -1;
  const id = select.value;
  if (!id) return;
  const buttons = [...document.querySelectorAll("button")]; buttons.forEach((b) => { b.disabled = true; });
  try {
    const rows = await recordPage(id, after), tab = get<HTMLInputElement>("tab").value, query = get<HTMLInputElement>("query").value.toLocaleLowerCase();
    lastStart = after; after = rows.at(-1)?.id ?? after;
    container.replaceChildren();
    let shown = 0;
    for (const row of rows) {
      if (tab && row.tab !== Number(tab) || query && !JSON.stringify(row).toLocaleLowerCase().includes(query)) continue;
      const item = document.createElement("article"), details = document.createElement("details"), title = document.createElement("summary"), body = document.createElement("pre");
      title.textContent = `${row.id} · Tab ${row.tab ?? "—"} · ${row.event.kind} · ${new Date(row.at).toLocaleString("az-AZ")}`;
      body.textContent = JSON.stringify(row, null, 2);
      details.append(title, body); item.append(details); container.append(item); shown++;
    }
    status.textContent = `${rows.length} qeyddən ${shown} göstərilir. ${rows.length ? "Son qeyd: " + after : "Yeni qeyd yoxdur."}`;
    const s = sessions.find((s) => s.id === id);
    get("metrics").textContent = s ? `${s.count.toLocaleString()} qeyd · ${s.assetCount.toLocaleString()} fayl · ${(s.assetBytes / 1048576).toFixed(1)} MiB · ${s.status === "completed" ? "Sessiya bitib; əhatə diagnostic qeydlərindədir" : "Toplama davam edir"}` : "";
    const estimate = await navigator.storage.estimate();
    get("storage").textContent = `Extension yaddaşı (təxmini): ${((estimate.usage ?? 0) / 1048576).toFixed(1)} MiB. Disk boşluğu bu göstəricidən müəyyən edilmir.`;
  } finally { buttons.forEach((b) => { b.disabled = false; }); }
}
async function refresh() {
  const selected = select.value;
  const state = await command<{ sessions: Session[] }>({ type: "state", includeObservedOrigins: false }); sessions = state.sessions;
  select.replaceChildren(...sessions.map((s) => new Option(new Date(s.created).toLocaleString("az-AZ") + " · " + s.origin, s.id)));
  if (sessions.some((s) => s.id === selected)) select.value = selected;
  after = lastStart; await load();
}
function run(work: () => Promise<void>) { void work().catch((error) => { status.textContent = String(error); }); }
get("first").onclick = () => run(() => load(true)); get("next").onclick = () => run(() => load());
get("refresh").onclick = () => run(refresh); select.onchange = () => run(() => load(true));
for (const id of ["query", "tab"]) get<HTMLInputElement>(id).onchange = () => { after = lastStart; run(() => load()); };
run(refresh);
