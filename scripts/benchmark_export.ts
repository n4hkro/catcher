import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import "fake-indexeddb/auto";
import { finishSession, saveAsset, startSession, writeBatch } from "../src/storage/database";
import { harStream } from "../src/export/har";
import { endpoint } from "../src/core/urls";
import { LIMITS, type HttpExchange } from "../src/core/protocol";

// Synthetic read-only export benchmark; no site data or browser profile is used.
const origin = "https://benchmark.invalid";
const requests = 128, bodyBytes = 1024 * 1024;
const session = await startSession(900, origin, false, true);
try {
  const hash = await saveAsset(session.id, origin + "/body", "text/plain",
    new Uint8Array(bodyBytes).fill(65), session.tab, "debugger", undefined, { purpose: "response" });
  assert(hash);
  for (let start = 0, sequence = 0; start < requests; start += LIMITS.batch, sequence++) {
    const items = Array.from({ length: Math.min(LIMITS.batch, requests - start) }, (_, index) => {
      const at = session.created + start + index;
      const event: HttpExchange = {
        kind: "http", requestId: String(start + index), rawUrl: origin + "/body", url: endpoint(origin + "/body")!,
        method: "GET", resourceType: "Fetch", frameId: "main", requestHeaders: [], responseHeaders: [],
        status: 200, statusText: "OK", protocol: "h2", mime: "text/plain", requestBody: null, responseBody: hash,
        requestBodyState: "empty", responseBodyState: "captured", responseBodyEncoding: "binary",
        started: at, duration: 1, encoded: bodyBytes, decoded: bodyBytes, fromCache: false,
        fromServiceWorker: false, timing: {}, initiator: "", error: null,
      };
      return { at, event };
    });
    await writeBatch({ session: session.id, producer: "benchmark", sequence, items },
      { source: "debugger", frame: -1, document: "main", page: null });
  }
  const completed = await finishSession(session.id);
  globalThis.gc?.();
  const before = process.memoryUsage();
  let heapPeak = before.heapUsed, rssPeak = before.rss, exportedBytes = 0, entries = 0, previous = -1;
  const started = performance.now();
  const reader = harStream(completed).getReader();
  const decoder = new TextDecoder(); let pendingEntry = "";
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      exportedBytes += item.value.length;
      const text = decoder.decode(item.value, { stream: true });
      if (pendingEntry || /^,?\{"startedDateTime"/.test(text)) {
        pendingEntry += pendingEntry ? text : text.replace(/^,/, "");
        let entry: { startedDateTime: string; response: { content: { text: string } } };
        try { entry = JSON.parse(pendingEntry); } catch { continue; }
        pendingEntry = "";
        const at = Date.parse(entry.startedDateTime);
        assert(at >= previous); previous = at;
        assert.equal(entry.response.content.text, "A".repeat(bodyBytes));
        entries++;
      }
      const memory = process.memoryUsage();
      heapPeak = Math.max(heapPeak, memory.heapUsed);
      rssPeak = Math.max(rssPeak, memory.rss);
    }
  } finally { await reader.cancel(); }
  const milliseconds = performance.now() - started;
  assert.equal(entries, requests);
  assert.equal(pendingEntry, "");
  globalThis.gc?.();
  console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform, indexedDB: "fake-indexeddb" },
    requests, uniqueStoredBodyBytes: bodyBytes, exportedBytes, entries, milliseconds,
    mebibytesPerSecond: exportedBytes / 1024 / 1024 / (milliseconds / 1000),
    heapBeforeBytes: before.heapUsed, heapPeakBytes: heapPeak, heapAfterGcBytes: process.memoryUsage().heapUsed,
    rssBeforeBytes: before.rss, rssPeakBytes: rssPeak, garbageCollectionExposed: !!globalThis.gc,
    limitation: "Node synthetic export with payload/ordering checks; not browser peak memory, disk throughput or a max-quota stress test." }, null, 2));
} finally { await finishSession(session.id); }
