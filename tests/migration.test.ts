import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { assetChunks, assets, database, records } from "../src/storage/database";
test("v1 upgrade preserves legacy Blob assets and event IDs; old writers fail closed on schema downgrade", async () => {
  const old = await openDB("catcher-inventory-v2", 1, { upgrade(db) {
    db.createObjectStore("config"); db.createObjectStore("sessions", { keyPath: "id" });
    const events = db.createObjectStore("events", { keyPath: "id", autoIncrement: true });
    events.createIndex("session", "session"); events.createIndex("ordered", ["session", "id"]);
    db.createObjectStore("receipts", { keyPath: ["session", "producer"] }).createIndex("session", "session");
    db.createObjectStore("assets", { keyPath: ["session", "hash"] }).createIndex("session", "session");
  } });
  await old.put("assets", { session: "legacy", hash: "a".repeat(64), bytes: 3, mime: "text/plain", data: new Blob(["old"]) });
  await old.add("events", { id: 9, session: "legacy", at: 1, event: { kind: "diagnostic", code: "old", count: 1 } });
  old.close();
  const db = await database(); assert.equal(db.version, 2);
  const all = []; for await (const asset of assets("legacy")) { for await (const chunk of assetChunks(asset)) all.push(...chunk); }
  assert.equal(Buffer.from(all).toString(), "old");
  const ids = []; for await (const row of records("legacy")) ids.push(row.id);
  assert.deepEqual(ids, [9]);
  await assert.rejects(openDB("catcher-inventory-v2", 1), { name: "VersionError" });
});
