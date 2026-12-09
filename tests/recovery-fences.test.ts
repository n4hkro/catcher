import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assetChunks, assets, createAssetWriter, database, finishSession, recoverWrites, saveAsset, startSession } from "../src/storage/database";

test("a late finalizer cannot delete chunks already adopted by recovery", async (t) => {
  const s = await startSession(51, "https://recovery.test", false, true);
  t.after(() => finishSession(s.id));
  const writer = await createAssetWriter(s.id, s.origin, "application/octet-stream", 51);
  assert(writer);
  await writer.append(new Uint8Array([7, 8, 9]));
  assert.equal(await recoverWrites(s.id), 1);
  assert.equal(await writer.finish(), null, "the durable intent must fence a stale finalizer");
  for await (const asset of assets(s.id)) {
    const parts = []; for await (const bytes of assetChunks(asset)) parts.push(...bytes);
    assert.deepEqual(parts, [7, 8, 9]);
  }
  const saved = await (await database()).get("sessions", s.id);
  assert.equal(saved?.assetCount, 1); assert.equal(saved?.count, 1);
});

test("permission revocation after an awaited dedup lookup aborts the whole small-asset transaction", async (t) => {
  const s = await startSession(53, "https://recovery.test", false, true);
  t.after(() => finishSession(s.id));
  let permitted = true;
  const original = IDBObjectStore.prototype.getKey;
  IDBObjectStore.prototype.getKey = function (...args) {
    const request = original.apply(this, args);
    if (this.name === "assets") request.addEventListener("success", () => { permitted = false; });
    return request;
  };
  try { assert.equal(await saveAsset(s.id, s.origin, "text/plain", new Uint8Array([42]), 53, "debugger", 1024, undefined, () => permitted), null); }
  finally { IDBObjectStore.prototype.getKey = original; }
  const saved = await (await database()).get("sessions", s.id);
  assert.equal(saved?.assetCount, 0); assert.equal(saved?.count, 0);
});

test("recovery prevents stale append and is idempotent across concurrent callers", async (t) => {
  const s = await startSession(52, "https://recovery.test", false, true);
  t.after(() => finishSession(s.id));
  const writer = await createAssetWriter(s.id, s.origin, "text/plain", 52);
  assert(writer); await writer.append(new Uint8Array([1, 2]));
  const counts = await Promise.all([recoverWrites(s.id), recoverWrites(s.id)]);
  assert.equal(counts.reduce((a, b) => a + b), 1);
  await assert.rejects(writer.append(new Uint8Array([3])), /closed|recovered|interrupted/i);
  assert.equal(await (await database()).get("journal", writer.id), undefined);
  const saved = await (await database()).get("sessions", s.id);
  assert.equal(saved?.count, 1); assert.equal(saved?.assetBytes, 2);
});
