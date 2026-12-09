import { command, type Session } from "../../core/protocol";
import { exportTo } from "../../export/archive";
import { holdTemporary, temporaryName } from "../../export/temporary";
const params = new URLSearchParams(location.search),
  kind = params.get("format") === "zip" ? "zip" : "json";
const button = document.querySelector("button")!,
  status = document.getElementById("status")!;
document.getElementById("format")!.textContent = kind.toUpperCase();
document.getElementById("description")!.textContent = kind === "zip"
  ? "Məzmun faylları, şəbəkə tarixçəsi və əhatə hesabatı bir arxivdə saxlanacaq."
  : "Sessiyanın inventarı və metadata-sı saxlanacaq. Məzmun faylları üçün ZIP seçin.";
async function init() {
  const { sessions } = await command<{ sessions: Session[] }>({
    type: "state",
    includeObservedOrigins: false,
  });
  const s = sessions.find(
    (s) => s.id === params.get("session") && s.status === "completed",
  );
  if (!s || s.deleteRequested) throw Error("Bitmiş və silinməyən sessiya tapılmadı.");
  status.textContent =
    (s.scope === "all-tabs" ? "Bütün tablar · " + (s.tabs?.length ?? 0) + " tab" : s.origin) + " · " + s.count + " qeyd · " + kind.toUpperCase();
  document.getElementById("session-mode")!.textContent =
    (s.deepCapture ? "Dərin toplama" : "İnventar rejimi") + " · Statik resurslar: " + (s.staticContent ? "Açıq" : "Bağlı");
  const label = kind.toUpperCase() + " faylını saxla";
  button.textContent = label;
  button.disabled = false;
  const cancel = document.getElementById("cancel") as HTMLButtonElement;
  const profile = document.getElementById("profile") as HTMLSelectElement;
  profile.hidden = kind !== "zip";
  button.onclick = async () => {
    const controller = new AbortController();
    cancel.hidden = false;
    cancel.onclick = () => controller.abort();
    const options = { profile: profile.value as "compact" | "compatibility", signal: controller.signal,
      progress: (file: string, count: number) => { status.textContent = count + " fayl · " + file; } };
    button.disabled = true;
    button.textContent = "Hazırlanır…";
    status.dataset.kind = "progress";
    status.textContent = "İxrac hazırlanır. Bu səhifəni açıq saxlayın.";
    try {
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options: {
            suggestedName: string;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const name = "catcher-" + s.id + "." + kind;
      if (picker) {
        const handle = await picker.call(window, { suggestedName: name });
        const sink = await handle.createWritable();
        try {
          await exportTo(s, kind, sink, options);
        } catch (e) {
          await sink.abort().catch(() => {});
          throw e;
        }
      } else {
        // OPFS is the extension's origin, separate from a captured site's filesystem.
        const root = await navigator.storage.getDirectory();
        const temporary = temporaryName("file");
        const release = await holdTemporary(temporary);
        try {
        const handle = await root.getFileHandle(temporary, { create: true });
        const sink = await handle.createWritable();
        try {
          await exportTo(s, kind, sink, options);
          const file = await handle.getFile();
          const url = URL.createObjectURL(file), a = document.createElement("a");
          a.href = url; a.download = name; a.click();
          // Anchor download has no reliable completion callback. Keep the file
          // until explicit cleanup; a timer could delete a slow download.
          window.addEventListener("pagehide", () => { URL.revokeObjectURL(url); void release(); }, { once: true });
        } catch (error) {
          await sink.abort().catch(() => {});
          await root.removeEntry(temporary).catch(() => {});
          throw error;
        }
        } catch (error) { await release(); throw error; }
      }
      status.textContent = picker ? "İxrac tamamlandı." : "Arxiv hazırdır; yükləmə başladıldı. Faylı saxladıqdan sonra bu səhifəni bağlayın. Müvəqqəti nüsxəni Qeydlər səhifəsində təmizləyə bilərsiniz.";
    } catch (e) {
      const canceled = e instanceof DOMException && e.name === "AbortError";
      status.dataset.kind = canceled ? "idle" : "error";
      status.textContent = canceled ? "İxrac ləğv edildi. Yenidən saxlaya bilərsiniz." : String(e).replace(/^Error:\s*/, "");
    } finally {
      cancel.hidden = true;
      button.disabled = false;
      button.textContent = label;
    }
  };
}
void init().catch((e) => {
  status.dataset.kind = "error";
  status.textContent = String(e);
});
