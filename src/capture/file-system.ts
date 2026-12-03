import { LIMITS } from "../core/protocol";

export interface FileSystemLimits {
  bytes: number;
  fileBytes: number;
  entries: number;
  milliseconds: number;
}
export interface PrivateFile {
  path: string[];
  kind: "file" | "directory";
  size?: number;
  mime?: string;
  lastModified?: number;
  base64?: string;
  body?: string | null;
  state: string;
}

// Runs in an isolated world; never opens an external user-selected directory,
// acquires a sync access handle, writes a file or creates a child entry.
export async function collectFileSystem(limits: FileSystemLimits) {
  const result = { format: "CATCHER_OPFS_STATE_V1", url: location.href,
    available: typeof navigator.storage?.getDirectory === "function",
    entries: [] as PrivateFile[], bytes: 0, complete: false, errors: [] as string[], limits };
  if (!result.available) return result;
  const deadline = Date.now() + limits.milliseconds;
  let truncated = false;
  async function bounded<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("OPFS timeout")), Math.max(1, deadline - Date.now()));
      })]);
    } finally { clearTimeout(timer); }
  }
  async function walk(directory: FileSystemDirectoryHandle, path: string[]) {
    if (path.length > 32) { truncated = true; return; }
    const iterator = (directory as FileSystemDirectoryHandle & {
      values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
    }).values();
    try {
      for (;;) {
        if (Date.now() >= deadline || result.entries.length >= limits.entries) { truncated = true; break; }
        const next = await bounded(iterator.next());
        if (next.done) break;
        const handle = next.value;
        const entry: PrivateFile = { path: [...path, handle.name], kind: handle.kind, state: "unavailable" };
        const metadata = new TextEncoder().encode(JSON.stringify(entry)).length + 256;
        if (result.bytes + metadata > limits.bytes) { truncated = true; break; }
        result.bytes += metadata;
        result.entries.push(entry);
        try {
          if (handle.kind === "directory") {
            entry.state = "directory";
            await walk(handle as FileSystemDirectoryHandle, entry.path);
            continue;
          }
          const file = await bounded((handle as FileSystemFileHandle).getFile());
          entry.size = file.size; entry.mime = file.type || "application/octet-stream";
          entry.lastModified = file.lastModified;
          if (file.size > limits.fileBytes) { entry.state = "oversize"; truncated = true; continue; }
          if (result.bytes + Math.ceil(file.size / 3) * 4 > limits.bytes) {
            entry.state = "budget"; truncated = true; continue;
          }
          const bytes = new Uint8Array(await bounded(file.arrayBuffer()));
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192)
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          entry.base64 = btoa(binary); result.bytes += entry.base64.length;
          entry.state = "captured";
        } catch (error) {
          entry.state = "unavailable";
          result.errors.push((entry.path.join("/") + ": " + String(error)).slice(0, 360));
        }
      }
    } finally { if (iterator.return) await bounded(iterator.return()); }
  }
  try {
    if (Date.now() >= deadline) truncated = true;
    else await walk(await bounded(navigator.storage.getDirectory()), []);
  } catch (error) { result.errors.push(String(error).slice(0, 240)); }
  result.complete = !truncated && !result.errors.length;
  return result;
}

export const fileSystemLimits: FileSystemLimits = {
  bytes: LIMITS.generatedBytes, fileBytes: LIMITS.storageValue,
  entries: LIMITS.fileSystemEntries, milliseconds: 6000,
};
export const fileSystemExpression = `(${collectFileSystem.toString()})(${JSON.stringify(fileSystemLimits)})`;
