import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { database, eraseSession, finishSession, startSession, writeBatch } from "../src/storage/database";

test("large-session deletion commits bounded pages and resumes after an interrupted transaction", async () => {
  const s = await startSession(99, "https://delete.test", false);
  await writeBatch({ session: s.id, producer: "fixture", sequence: 0, items: Array.from({ length: 300 }, (_, i) => ({ at: i,
    event: { kind: "diagnostic" as const, code: "fixture", count: 1, outcome: "info" as const } })) },
  { source: "extension", tab: 99, frame: 0, document: "fixture", page: null });
  await finishSession(s.id);
  const original = IDBCursor.prototype.delete; let deleted = 0;
  IDBCursor.prototype.delete = function () {
    const request = original.call(this);
    if (++deleted === 130) (this.source instanceof IDBIndex ? this.source.objectStore : this.source).transaction.abort();
    return request;
  };
  try { await assert.rejects(eraseSession(s.id)); }
  finally { IDBCursor.prototype.delete = original; }
  const db = await database();
  assert((await db.get("sessions", s.id))?.deleteRequested);
  assert.equal(await db.countFromIndex("events", "session", s.id), 172);
  await eraseSession(s.id);
  assert.equal(await db.get("sessions", s.id), undefined);
  assert.equal(await db.countFromIndex("events", "session", s.id), 0);
  assert.equal(await db.countFromIndex("receipts", "session", s.id), 0);
});
