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

test("sparse IndexedDB arrays consume the value budget and preserve holes separately from undefined", async () => {
  browserGlobals();
  const sparse = new Array(10_000);
  sparse[1] = undefined;
  sparse[2] = "present";
  const db = await seed("sparse-value-budget", [sparse]);
  try {
    const state = await collectPageState({ ...pageStateLimits, valueBytes: 512 });
    const store = state.databases.find((entry) => entry.name === db.name)!.stores[0]!;
    const record = store.records[0]!;
    const value = record.value as { $type: string; length: number; entries: unknown[] };
    assert.equal(value.$type, "Array");
    assert.equal(value.length, 10_000);
    assert.deepEqual(value.entries.slice(0, 3), [{ $type: "Hole" }, { $type: "Undefined" }, "present"]);
    assert(value.entries.length < 16, "Sparse slots must not expand beyond the value budget");
    assert.equal(record.complete, false);
    assert.equal(store.complete, false);
    assert.equal(state.complete, false);
    assert(JSON.stringify(value).includes("array-budget"));
    const saved = await new Promise<unknown[]>((resolve) => {
      db.transaction("data").objectStore("data").get(0).onsuccess = (event) => resolve((event.target as IDBRequest).result);
    });
    assert.equal(saved.length, 10_000);
    assert.equal(0 in saved, false);
    assert.equal(1 in saved, true);
    assert.equal(saved[2], "present");
  } finally { await remove(db); }
});

test("small sparse IndexedDB arrays remain complete with their original slot positions", async () => {
  browserGlobals();
  const sparse = new Array(4);
  sparse[1] = undefined;
  sparse[2] = "present";
  const db = await seed("sparse-complete", [sparse]);
  try {
    const state = await collectPageState(pageStateLimits);
    const record = state.databases.find((entry) => entry.name === db.name)!.stores[0]!.records[0]!;
    assert.deepEqual((record.value as { entries: unknown[] }).entries,
      [{ $type: "Hole" }, { $type: "Undefined" }, "present", { $type: "Hole" }]);
    assert.equal(record.complete, true);
    assert.equal(state.complete, true);
  } finally { await remove(db); }
});

for (const [kind, value] of [
  ["Array", ["x", ...Array.from({ length: 1000 }, (_, i) => i)]],
  ["Object", Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ["key-" + i, i]))],
  ["Map", new Map(Array.from({ length: 1000 }, (_, i) => ["key-" + i, i]))],
  ["Set", new Set(["x", ...Array.from({ length: 1000 }, (_, i) => i)])],
] as const) {
  test("dense IndexedDB " + kind + " values stop when the remaining value budget cannot encode another entry", async () => {
    browserGlobals();
    const db = await seed("dense-value-budget-" + kind, [value]);
    try {
      const state = await collectPageState({ ...pageStateLimits, valueBytes: 512 });
      const store = state.databases.find((entry) => entry.name === db.name)!.stores[0]!;
      const record = store.records[0]!;
      const encoded = record.value as { $type: string; entries: unknown[] };
      assert.equal(encoded.$type, kind);
      assert(encoded.entries.length < 16, "Rejected values must not create an unbounded sequence of truncation markers");
      assert(JSON.stringify(encoded).length < 1024, "Encoded value must stay within a bounded overhead of its byte budget");
      assert.equal(record.complete, false);
      assert.equal(store.complete, false);
      assert.equal(state.complete, false);
      const saved = await new Promise<unknown>((resolve) => {
        db.transaction("data").objectStore("data").get(0).onsuccess = (event) => resolve((event.target as IDBRequest).result);
      });
      assert.deepEqual(saved, value, "Snapshotting must not modify the stored value");
    } finally { await remove(db); }
  });
}

test("storage snapshots stop reading records when the remaining total budget cannot encode a value", async () => {
  browserGlobals();
  const db = await seed("total-remainder-budget", Array.from({ length: 1000 }, () => "x"));
  try {
    const state = await collectPageState({ ...pageStateLimits, bytes: 512 });
    const store = state.databases.find((entry) => entry.name === db.name)!.stores[0]!;
    assert.equal(store.count, 1000);
    assert(store.records.length < 16, "A remainder smaller than one value must end the cursor read");
    assert(JSON.stringify(store.records).length < 1024);
    assert.equal(store.complete, false);
    assert.equal(state.complete, false);
    assert(state.truncated > 0);
  } finally { await remove(db); }
});
