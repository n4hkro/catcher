import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { startSession, finishSession, saveAsset, records, writeBatch } from "../src/storage/database";
import { har } from "../src/export/har";
import { coverage } from "../src/export/report";
import { captureAllows } from "../src/core/capture-scope";
import type { Evidence } from "../src/core/protocol";

test("all-tabs stores cross-origin content with source tabs, deduplicates bytes and keeps legacy tab boundaries", async () => {
  const bytes = new TextEncoder().encode("same representation in two tabs");
  const single = await startSession(1, "https://first.test", false, true);
  assert.equal(await saveAsset(single.id, single.origin, "text/plain", bytes, 2, "debugger"), null);
  assert.equal(await saveAsset(single.id, "https://second.test/", "text/plain", bytes, 1, "debugger"), null);
  await finishSession(single.id);
  const all = await startSession(1, single.origin, false, true, "all-tabs");
  for (const tab of [1, 2]) assert(await saveAsset(all.id, "https://second.test/a", "text/plain", bytes, tab, "debugger"));
  for (const raw of ["chrome://settings", "file:///secret", "data:text/plain,no", "https://user:pass@site.test/"])
    assert.equal(captureAllows(all, raw), false, raw);
  assert.equal(captureAllows(all, "wss://second.test/socket"), true);
  assert.equal(await saveAsset(all.id, "https://second.test/a", "text/plain", bytes, -1, "debugger"), null);
  const completed = await finishSession(all.id);
  assert.equal(completed.assetCount, 1);
  const rows = []; for await (const row of records(all.id)) rows.push(row);
  assert.deepEqual(rows.map((row) => row.tab), [1, 2]);
  assert.equal((await coverage(completed)).origins[0]!.contentAllowed, true);
});

test("HAR never merges equal browser request IDs or suppresses exchanges from a different tab", async () => {
  const s = await startSession(1, "https://site.test", false, true, "all-tabs");
  const at = Date.now(), url = { origin: s.origin, path: "/api", queryKeys: [], hashRoute: null };
  const network: Extract<Evidence, { kind: "network" }> = {
    kind: "network", phase: "complete", requestId: "same-id", method: "GET", resourceType: "fetch",
    url, status: 200, fromCache: false, redirect: null, mime: "text/plain", size: 1, error: null, headerNames: [],
  };
  for (const tab of [1, 2]) await writeBatch({ session: s.id, producer: "net-" + tab, sequence: 0, items: [{ at, event: network }] },
    { source: "webRequest", tab, frame: 0, document: "same-document", page: null });
  await writeBatch({ session: s.id, producer: "cdp", sequence: 0, items: [{ at, event: {
    kind: "http", requestId: "cdp-unique", url, rawUrl: s.origin + "/api", method: "GET", resourceType: "Fetch", frameId: "frame",
    requestHeaders: [], responseHeaders: [], status: 200, statusText: "OK", protocol: "h2", mime: "text/plain",
    requestBody: null, responseBody: null, requestBodyState: "empty", responseBodyState: "unavailable",
    started: at, duration: 1, encoded: null, decoded: null, fromCache: false, fromServiceWorker: false, timing: {}, initiator: "", error: null,
  } }] }, { source: "debugger", tab: 2, frame: -1, document: "", page: null });
  const result = (await har(await finishSession(s.id))).log.entries;
  assert.equal(result.length, 2);
  assert.equal(result.find((e) => e._rawCapture.tab === 1)?._rawCapture.source, undefined);
  assert.equal(result.find((e) => e._rawCapture.tab === 2)?._rawCapture.source, "debugger");
});
