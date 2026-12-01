import { command, type Session } from "../../core/protocol";
import { exportTo } from "../../export/archive";
const params = new URLSearchParams(location.search),
  kind = params.get("format") === "zip" ? "zip" : "json";
const button = document.querySelector("button")!,
  status = document.getElementById("status")!;
async function init() {
  const { sessions } = await command<{ sessions: Session[] }>({
    type: "state",
  });
  const s = sessions.find(
    (s) => s.id === params.get("session") && s.status === "completed",
  );
  if (!s) throw Error("Bitmiş sessiya tapılmadı.");
  status.textContent =
    s.origin + " · " + s.count + " qeyd · " + kind.toUpperCase();
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options: {
            suggestedName: string;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      const name = "raw-capture-" + s.id + "." + kind;
      if (picker) {
        const handle = await picker.call(window, { suggestedName: name });
        const sink = await handle.createWritable();
        try {
          await exportTo(s, kind, sink);
        } catch (e) {
          await sink.abort().catch(() => {});
          throw e;
        }
      } else {
        const chunks: ArrayBuffer[] = [];
        await exportTo(
          s,
          kind,
          new WritableStream({
            write(b) {
              chunks.push(Uint8Array.from(b).buffer);
            },
          }),
        );
        const url = URL.createObjectURL(new Blob(chunks)),
          a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      status.textContent = "İxrac tamamlandı.";
    } catch (e) {
      status.textContent = String(e);
    } finally {
      button.disabled = false;
    }
  };
}
void init().catch((e) => {
  status.textContent = String(e);
});
