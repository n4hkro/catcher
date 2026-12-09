import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as v from "valibot";
import { capturePolicySchema } from "../src/core/protocol";
import { policyStopReason } from "../src/core/capture-policy";
import { createAssetWriter, database, finishSession, startSession } from "../src/storage/database";

test("capture thresholds are opt-in, include unfinished bytes and distinguish zero from no limit", async (t) => {
  assert.deepEqual(v.parse(capturePolicySchema, {}), { maxBytes: null, maxDurationMs: null, largeResponses: "stream" });
  for (const value of [0, -1, Infinity, NaN, 1.5]) assert.throws(() => v.parse(capturePolicySchema, { maxBytes: value }));
  const s = await startSession(60, "https://policy.test", false, true, "tab", { maxBytes: 3, maxDurationMs: 1000, largeResponses: "stream" });
  t.after(() => finishSession(s.id));
  assert.equal(policyStopReason(s, s.created + 999), undefined);
  assert.equal(policyStopReason(s, s.created + 1000), "duration");
  const writer = await createAssetWriter(s.id, s.origin, "text/plain", 60);
  assert(writer); await writer.append(new Uint8Array([1, 2, 3]));
  const db = await database();
  const pending = (await db.get("sessions", s.id))!;
  assert.equal(pending.pendingBytes, 3); assert.equal(policyStopReason(pending, s.created), "content-budget");
  await writer.finish();
  const done = (await db.get("sessions", s.id))!;
  assert.equal(done.pendingBytes, 0); assert.equal(done.assetBytes, 3);
  assert.equal(policyStopReason({ ...done, policy: undefined }, s.created + 10 ** 10), undefined);
  assert.equal(policyStopReason(await finishSession(s.id)), undefined);
});
