import { command, type Session } from "../../core/protocol";
import { exportTo } from "../../export/archive";
import { holdTemporary, temporaryName } from "../../export/temporary";
import { directoryVolumes, exportVolumes } from "../../export/multipart";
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
      if (kind === "zip" && profile.value === "volumes") {
        const choose = (window as Window & { showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
        if (!choose) throw Error("Bu brauzerdə qovluğa yazı seçimi yoxdur. Kompakt ZIP seçin.");
        const directory = await choose.call(window, { mode: "readwrite" });
        await navigator.locks.request("catcher-volumes-" + s.id, { ifAvailable: true }, async (lock) => {
          if (!lock) throw Error("Bu sessiyanın başqa hissəli ixracı açıqdır.");
          const result = await exportVolumes(s, directoryVolumes(directory), { signal: controller.signal,
            progress: (part, bytes, resumed) => { status.textContent = `${part} hissə · ${(bytes / 1048576).toFixed(1)} MiB · ${resumed ? "Əvvəlki hissə yoxlanıldı" : "Saxlanıldı"}`; } });
          const guide = await (await directory.getFileHandle("README.txt", { create: true })).createWritable();
          await guide.write("Catcher independent ZIP64 volumes. Keep checkpoint.json and all part-*.zip + .zip.json receipts together. To resume, select this directory again in Catcher. To verify and reconstruct original files: npm run assemble -- VOLUMES_DIRECTORY EMPTY_OUTPUT_DIRECTORY. Each ZIP is independent; do not concatenate ZIP files. Completed volumes are SHA-256 checked before resume.\n"); await guide.close();
          status.textContent = `${result.parts} hissə tamamlandı. Birləşdirmə təlimatı README.txt faylındadır.`;
        });
        return;
      }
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
      status.textContent = canceled ? "İxrac dayandırıldı. Hissəli ixracı eyni qovluqdan davam etdirə bilərsiniz." : String(e).replace(/^Error:\s*/, "");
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
