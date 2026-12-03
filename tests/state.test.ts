import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { collectPageState, pageStateLimits } from "../src/capture/page-state";

function browserGlobals(local: Record<string, string> = {}) {
  const storage = (entries: Record<string, string>) => ({
    length: Object.keys(entries).length,
    key: (index: number) => Object.keys(entries)[index] ?? null,
    getItem: (key: string) => entries[key] ?? null,
  });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "https://state.test/" } });
  Object.defineProperty(globalThis, "window", { configurable: true,
    value: { localStorage: storage(local), sessionStorage: storage({}) } });
}
async function seed(name: string, values: unknown[]) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("data");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction("data", "readwrite");
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
  });
  values.forEach((value, key) => tx.objectStore("data").put(value, key));
  await done;
  return db;
}
async function remove(db: IDBDatabase) {
  const name = db.name; db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
  });
}

test("readonly storage snapshots bound cursor reads and retain total counts without altering the database", async () => {
  browserGlobals();
  const db = await seed("record-budget", Array.from({ length: 12 }, (_, i) => ({ text: "row-" + i })));
  try {
    const state = await collectPageState({ ...pageStateLimits, records: 3 });
    const store = state.databases.find((d) => d.name === db.name)!.stores[0]!;
    assert.equal(store.count, 12);
    assert.equal(store.records.length, 3);
    assert.equal(store.complete, false);
    assert.equal(state.complete, false);
    assert(state.truncated > 0);
    const rows = await new Promise<unknown[]>((resolve) => {
      db.transaction("data").objectStore("data").getAll().onsuccess = (event) => resolve((event.target as IDBRequest).result);
    });
    assert.deepEqual(rows, Array.from({ length: 12 }, (_, i) => ({ text: "row-" + i })));
    assert.equal(db.version, 1);
  } finally { await remove(db); }
});

test("storage value limits preserve keys and explicitly mark large strings and binary values", async () => {
  browserGlobals({ oversized: "a".repeat(2000), kept: "small" });
  const db = await seed("value-budget", [new Uint8Array(2000)]);
  try {
    const state = await collectPageState({ ...pageStateLimits, valueBytes: 512 });
    assert.equal(state.localStorage.find((v) => v.key === "oversized")!.complete, false);
    assert.equal(state.localStorage.find((v) => v.key === "kept")!.value, "small");
    const store = state.databases[0]!.stores[0]!;
    assert.equal(store.count, 1);
    assert.equal(store.records[0]!.complete, false);
    assert.equal(store.complete, false);
    assert(JSON.stringify(store.records).includes("binary-size"));
    assert(JSON.stringify(state).length < 4000);
  } finally { await remove(db); }
});

test("expired storage snapshots report incomplete coverage and do not open enumerated databases", async () => {
  browserGlobals({ untouched: "value" });
  const state = await collectPageState({ ...pageStateLimits, milliseconds: -1 });
  assert.equal(state.complete, false);
  assert(state.truncated > 0);
  assert.equal(state.records, 0);
  assert.equal(state.databases.length, 0);
});
