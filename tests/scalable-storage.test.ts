import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assetChunks, assets, changeSession, createAssetWriter, database, finishSession, journals, records, recoverWrites, saveAsset, startSession, writeBatch } from "../src/storage/database";
import { LIMITS, type Evidence } from "../src/core/protocol";
import { summarize } from "../cli/analyze";

test("writes continue past historic session ceilings; receipts and non-loss diagnostics remain atomic", async (t) => {
  const s = await startSession(1, "https://scale.test", true, true);
  t.after(() => finishSession(s.id));
  await changeSession(s.id, (s) => { s.count = 100_000; s.assetCount = 10_000; s.assetBytes = 1024 ** 3; });
  const batch = { session: s.id, producer: "same", sequence: 0,
    items: [{ at: 1, event: { kind: "diagnostic", code: "cdp-worker-recovered", outcome: "recovered", count: 1 } as Evidence }] };
  const context = { source: "extension" as const, frame: 0, document: "d", page: null };
  assert.deepEqual(await Promise.all([writeBatch(batch, context), writeBatch(batch, context)]), ["saved", "duplicate"]);
  assert(await saveAsset(s.id, s.origin, "text/plain", new Uint8Array([1]), 1));
  const end = await finishSession(s.id);
  assert.equal(end.count, 100_002); assert.equal(end.assetCount, 10_001);
  assert.equal(end.losses["cdp-worker-recovered"], undefined);
  assert.equal(end.diagnostics?.["cdp-worker-recovered"], 1);
});

test("durable chunks recover as a partial original with exact SHA-256 and no lost bytes", async (t) => {
  const s = await startSession(2, "https://journal.test", false, true);
  t.after(() => finishSession(s.id));
  const bytes = new Uint8Array(LIMITS.storageChunk + 37).map((_, i) => i % 251);
  const writer = await createAssetWriter(s.id, s.origin + "/unfinished", "application/octet-stream", 2);
  assert(writer); await writer.append(bytes);
  assert.equal((await (await database()).get("journal", writer.id))?.chunks, 2);
  assert.equal(await recoverWrites(s.id), 1);
  assert.equal(await recoverWrites(s.id), 0);
  const saved = []; for await (const a of assets(s.id)) saved.push(a);
  assert.equal(saved.length, 1); assert.equal(saved[0]!.data, undefined);
  const parts = []; for await (const part of assetChunks(saved[0]!)) parts.push(part);
  assert.deepEqual(Buffer.concat(parts), Buffer.from(bytes));
  assert.equal(saved[0]!.hash, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(saved[0]!.complete, false);
  for await (const _ of journals(s.id)) assert.fail("Recovered journal not committed atomically");
  for await (const row of records(s.id)) if (row.event.kind === "asset") assert.equal(row.event.complete, false);
});

test("chunk commit failure leaves an inspectable intent; stopped sessions reject late writes", async (t) => {
  const s = await startSession(3, "https://fence.test", false, true);
  t.after(() => finishSession(s.id));
  const writer = await createAssetWriter(s.id, s.origin, "text/plain", 3);
  assert(writer); await writer.append(new Uint8Array([1, 2, 3]));
  await finishSession(s.id);
  await assert.rejects(writer.append(new Uint8Array([4])), /closed|revoked/);
  assert.equal((await (await database()).get("journal", writer.id))?.bytes, 3);
  assert.equal((await (await database()).get("sessions", s.id))?.assetCount, 0);
});

test("analysis retains tab, document, frame and request provenance across all projections", () => {
  const doc = { records: [1, 2].flatMap((tab) => [
    { tab, frame: tab, document: "d" + tab, id: tab, event: { kind: "interaction", action: "click", target: { tag: "button" } } },
    { tab, frame: tab, document: "d" + tab, id: tab, event: { kind: "network", requestId: "same", url: {} } },
    { tab, frame: tab, document: "d" + tab, id: tab, event: { kind: "diagnostic", code: "x" } },
    { tab, frame: tab, document: "d" + tab, id: tab, event: { kind: "dom", nodes: [{ tag: "button" }] } },
  ]) };
  const r = summarize(doc);
  for (const rows of [r.controls, r.network, r.interactions, r.coverage.diagnostics])
    assert.deepEqual(rows.map((r) => (r as { tab: number }).tab), [1, 2]);
});
