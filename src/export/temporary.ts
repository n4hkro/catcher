import { deleteDB } from "idb";

const prefix = "catcher-export-v2-";
const ownedName = /^catcher-export-v2-(index|file)-\d+-[0-9a-f-]{36}$/;
export function temporaryName(kind: "index" | "file") { return prefix + kind + "-" + Date.now() + "-" + crypto.randomUUID(); }

/** Web Locks are released by the browser when an export page dies. */
export async function holdTemporary(name: string): Promise<() => Promise<void>> {
  if (typeof navigator === "undefined" || !navigator.locks) return async () => {};
  let ready!: () => void, release!: () => void;
  const acquired = new Promise<void>((resolve) => { ready = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const work = navigator.locks.request(name, async () => { ready(); await held; });
  await Promise.race([acquired, work]);
  return async () => { release(); await work; };
}

/** Explicit maintenance removes only this version's disposable export data. */
export async function cleanTemporaryExports() {
  if (!navigator.locks || !indexedDB.databases) throw Error("Brauzer müvəqqəti ixracın təhlükəsiz təmizlənməsini dəstəkləmir.");
  let removed = 0, busy = 0;
  const errors: string[] = [];
  const clean = async (name: string, remove: () => Promise<unknown>) => {
    if (!ownedName.test(name)) return;
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) { busy++; return; }
      await remove(); removed++;
    }).catch((error) => { errors.push(name + ": " + String(error)); });
  };
  for (const db of await indexedDB.databases()) if (db.name?.startsWith(prefix + "index-"))
    await clean(db.name, () => new Promise<void>((resolve, reject) => {
      void deleteDB(db.name!, { blocked() { reject(Error("Müvəqqəti bazanı istifadə edən səhifə açıqdır.")); } }).then(resolve, reject);
    }));
  try {
    const root = await navigator.storage.getDirectory();
    // Snapshot names first; deleting entries while iterating can skip files.
    const files: string[] = [];
    for await (const [name, handle] of (root as FileSystemDirectoryHandle & {
      entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
    }).entries()) if (handle.kind === "file" && ownedName.test(name)) files.push(name);
    for (const name of files) await clean(name, () => root.removeEntry(name));
  } catch (error) { errors.push(String(error)); }
  return { removed, busy, errors };
}
