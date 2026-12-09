import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from "idb";
import { holdTemporary, temporaryName } from "./temporary";
type Key = [string, string, number, number];
interface ScratchDB extends DBSchema {
  rows: { key: Key; value: { key: Key; value: unknown } };
  flags: { key: string; value: boolean };
}
/** Disposable export indexes. No original capture bytes are stored here. */
export class ExportScratch {
  private constructor(private name: string, private db: IDBPDatabase<ScratchDB>, private release: () => Promise<void>) {}
  static async create() {
    const name = temporaryName("index");
    const release = await holdTemporary(name);
    try {
    const db = await openDB<ScratchDB>(name, 1, { upgrade(db) {
      db.createObjectStore("rows", { keyPath: "key" }); db.createObjectStore("flags");
    } });
    return new ExportScratch(name, db, release);
    } catch (error) { await release(); throw error; }
  }
  async put(kind: string, group: string, order: number, id: number, value: unknown) {
    await this.db.put("rows", { key: [kind, group, order, id], value });
  }
  async *rows<T>(kind: string, group: string, from = -Number.MAX_VALUE, to = Number.MAX_VALUE) {
    const upper: Key = [kind, group, to, Number.MAX_VALUE];
    let lower: Key = [kind, group, from, -Number.MAX_VALUE], exclusive = false;
    for (;;) {
      const page = await this.db.getAll("rows", IDBKeyRange.bound(lower, upper, exclusive), 128);
      if (!page.length) return;
      for (const row of page) yield { key: row.key, value: row.value as T };
      lower = page.at(-1)!.key; exclusive = true;
    }
  }
  async *groups(kind: string) {
    let lower: (string | number)[] = [kind, ""];
    for (;;) {
      const keys = await this.db.getAllKeys("rows", IDBKeyRange.bound(lower, [kind, "\uffff"], true), 1);
      const key = keys[0]; if (!key) return;
      yield key[1]; lower = [kind, key[1], Number.MAX_VALUE, Number.MAX_VALUE];
    }
  }
  async remove(key: Key) { await this.db.delete("rows", key); }
  async seen(key: string) {
    const tx = this.db.transaction("flags", "readwrite");
    const seen = await tx.store.get(key);
    if (!seen) await tx.store.put(true, key);
    await tx.done;
    return !!seen;
  }
  async has(key: string) { return !!await this.db.get("flags", key); }
  async close() { this.db.close(); try { await deleteDB(this.name); } finally { await this.release(); } }
}
