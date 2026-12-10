import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { database, deleteSessionPage, eraseSession, finishSession, requestSessionDeletion, saveAsset, startSession, writeBatch } from "../src/storage/database";

test("large-session deletion commits bounded pages and resumes after an interrupted transaction", async () => {
  const s = await startSession(99, "https://delete.test", false);
  await writeBatch({ session: s.id, producer: "fixture", sequence: 0, items: Array.from({ length: 900 }, (_, i) => ({ at: i,
    event: { kind: "diagnostic" as const, code: "fixture", count: 1, outcome: "info" as const } })) },
  { source: "extension", tab: 99, frame: 0, document: "fixture", page: null });
  await finishSession(s.id);
  const original = IDBObjectStore.prototype.delete; let deleted = 0;
  IDBObjectStore.prototype.delete = function (key) {
    const request = original.call(this, key);
    if (++deleted === 130) this.transaction.abort();
    return request;
  };
  try { await assert.rejects(eraseSession(s.id)); }
  finally { IDBObjectStore.prototype.delete = original; }
  const db = await database();
  assert((await db.get("sessions", s.id))?.deleteRequested);
  assert.equal(await db.countFromIndex("events", "session", s.id), 900, "Aborted first page leaves every record intact");
  assert.equal((await db.get("sessions", s.id))?.deletion?.phase, "events");
  assert.equal((await db.get("sessions", s.id))?.deletion?.records, 0, "Rolled-back deletes do not increment progress");
  await eraseSession(s.id);
  assert.equal(await db.get("sessions", s.id), undefined);
  assert.equal(await db.countFromIndex("events", "session", s.id), 0);
  assert.equal(await db.countFromIndex("receipts", "session", s.id), 0);
});

test("deletion resumes its committed phases and removes chunked session files", async () => {
  const s = await startSession(100, "https://delete-chunks.test", true);
  await writeBatch({ session: s.id, producer: "fixture", sequence: 0, items: Array.from({ length: 520 }, (_, i) => ({ at: i,
    event: { kind: "diagnostic" as const, code: "fixture", count: 1, outcome: "info" as const } })) },
  { source: "extension", tab: 100, frame: 0, document: "fixture", page: null });
  const bytes = new Uint8Array(300 * 1024).fill(17);
  const hash = await saveAsset(s.id, "https://delete-chunks.test/payload", "application/octet-stream", bytes, 100);
  assert(hash);
  await finishSession(s.id);
  await requestSessionDeletion(s.id);
  const db = await database();
  let more = true, pages = 0;
  while (more) {
    more = !await deleteSessionPage(s.id);
    pages++;
    if (pages === 1) {
      const progress = (await db.get("sessions", s.id))!;
      assert(progress.deleteRequested !== undefined);
      assert.equal(progress.deletion?.phase, "events");
      assert.equal(progress.deletion?.records, 512);
    }
    assert(pages < 20, "Deletion advances with bounded work");
  }
  assert.equal(await db.get("sessions", s.id), undefined);
  assert.equal((await db.getAll("chunks")).some((chunk) => chunk.owner === hash), false);
});
