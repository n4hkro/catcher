import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { finishSession, saveAsset, startSession, writeBatch } from "../src/storage/database";
import { har, harStream } from "../src/export/har";
import { endpoint } from "../src/core/urls";
import type { HttpExchange } from "../src/core/protocol";

const origin = "https://export.test";
function exchange(id: string, hash: string, started: number): HttpExchange {
  return {
    kind: "http", requestId: id, rawUrl: origin + "/body", url: endpoint(origin + "/body")!,
    method: "GET", resourceType: "Fetch", frameId: "main", requestHeaders: [],
    responseHeaders: [{ name: "Content-Type", value: "text/plain; charset=utf-8" }],
    status: 200, statusText: "OK", protocol: "h2", mime: "text/plain",
    requestBody: null, responseBody: hash, requestBodyState: "empty", responseBodyState: "captured",
    responseBodyEncoding: "binary", started, duration: 10, encoded: null, decoded: null,
    fromCache: false, fromServiceWorker: false, timing: {}, initiator: "", error: null,
  };
}

test("HAR streams repeated bodies on demand and cancellation stops further body reads", async (t) => {
  const session = await startSession(901, origin, false, true);
  t.after(() => finishSession(session.id));
  const hash = await saveAsset(session.id, origin + "/body", "text/plain",
    new Uint8Array(256 * 1024).fill(65), session.tab, "debugger", undefined, { purpose: "response" });
  assert(hash);
  const at = Date.now();
  await writeBatch({ session: session.id, producer: "streaming", sequence: 0,
    items: Array.from({ length: 12 }, (_, i) => ({ at: at + i, event: exchange(String(i), hash, at + 11 - i) })) },
  { source: "debugger", frame: -1, document: "main", page: null });
  const completed = await finishSession(session.id);
  const read = Blob.prototype.arrayBuffer;
  let bodyReads = 0;
  t.mock.method(Blob.prototype, "arrayBuffer", function (this: Blob) {
    bodyReads++;
    return read.call(this);
  });
  const reader = harStream(completed).getReader();
  t.after(() => reader.cancel());
  await reader.read(); // HAR prefix
  let firstEntry = "", entry: ReturnType<typeof JSON.parse> | undefined;
  // A JSON entry may span chunks (especially a long WebSocket history).
  for (let i = 0; i < 8 && !entry; i++) {
    const chunk = await reader.read(); assert(!chunk.done);
    firstEntry += new TextDecoder().decode(chunk.value);
    try { entry = JSON.parse(firstEntry); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  assert(entry, "The first entry must finish before later bodies are read");
  assert.equal(Date.parse(entry.startedDateTime), at);
  assert.equal(entry.response.content.text.length, 256 * 1024);
  assert(bodyReads <= 2, "Only the current body and at most one prefetched body may be read, got " + bodyReads);
  await reader.cancel();
  assert(bodyReads <= 2, "Cancellation must leave later bodies unread");
});

test("HAR preserves invalid text bytes as base64 and honors binary body charsets", async (t) => {
  const session = await startSession(902, origin, false, true);
  t.after(() => finishSession(session.id));
  const cases = [
    { bytes: new Uint8Array([0x41, 0xff, 0xe2, 0x82]), charset: "utf-8", base64: true },
    { bytes: new Uint8Array([0xc0]), charset: "windows-1251", base64: false },
  ];
  for (const [i, item] of cases.entries()) {
    const hash = await saveAsset(session.id, origin + "/body", "text/plain", item.bytes,
      session.tab, "debugger", undefined, { purpose: "response" });
    assert(hash);
    const event = exchange(String(i), hash, Date.now() + i);
    event.responseHeaders[0]!.value = "text/plain; charset=" + item.charset;
    await writeBatch({ session: session.id, producer: "bytes", sequence: i,
      items: [{ at: event.started, event }] },
    { source: "debugger", frame: -1, document: "main", page: null });
  }
  const entries = (await har(await finishSession(session.id))).log.entries;
  assert.equal(entries[0]!.response.content.encoding, "base64");
  assert.deepEqual(Buffer.from(entries[0]!.response.content.text!, "base64"), Buffer.from(cases[0]!.bytes));
  assert.equal(entries[1]!.response.content.text, "А");
  assert.equal(entries[1]!.response.content.encoding, undefined);
});

test("HAR retains cached representation headers and charset after a wire 304", async (t) => {
  const session = await startSession(903, origin, false, true);
  t.after(() => finishSession(session.id));
  // These bytes are valid in both encodings but represent different text.
  const bytes = new Uint8Array([0xc3, 0xa9]);
  const hash = await saveAsset(session.id, origin + "/body", "text/plain", bytes,
    session.tab, "debugger", undefined, { purpose: "response" });
  assert(hash);
  const event = exchange("revalidated", hash, Date.now());
  event.responseHeaders = [
    { name: "Content-Type", value: "text/plain; charset=windows-1252" },
    { name: "Content-Length", value: "2" },
    { name: "ETag", value: '"old"' },
  ];
  event.fromCache = true;
  await writeBatch({ session: session.id, producer: "revalidation", sequence: 0, items: [
    { at: event.started, event },
    { at: event.started + 1, event: { kind: "http-headers", requestId: event.requestId,
      url: event.url, rawUrl: event.rawUrl, phase: "response", status: 304,
      headers: [{ name: "etag", value: '"validated"' }] } },
  ] }, { source: "debugger", frame: -1, document: "main", page: null });
  const completed = await finishSession(session.id);
  for (const archive of [await har(completed), await new Response(harStream(completed)).json()]) {
    const [entry] = archive.log.entries;
    assert.equal(entry.response.content.text, "\u00c3\u00a9", "304 must not reinterpret cached Windows-1252 bytes as UTF-8");
    assert.equal(entry.response.content.encoding, undefined);
    assert.equal(entry.response.status, 200);
    assert.equal(entry._rawCapture.wireStatus, 304);
    assert.equal(entry._rawCapture.fromCache, true);
    assert.deepEqual(entry.cache, {});
    assert.equal(entry.response.bodySize, 2);
    assert.deepEqual(entry.response.headers, [
      event.responseHeaders[0], event.responseHeaders[1], { name: "etag", value: '"validated"' },
    ]);
  }
});

test("HAR uses replacement ExtraInfo headers and does not merge unrelated or non-304 responses", async (t) => {
  const session = await startSession(904, origin, false, true);
  t.after(() => finishSession(session.id));
  const hash = await saveAsset(session.id, origin + "/body", "text/plain", new Uint8Array([0xc3, 0xa9]),
    session.tab, "debugger", undefined, { purpose: "response" });
  assert(hash);
  for (const [i, status, sameUrl] of [[0, 304, true], [1, 200, true], [2, 304, false]] as const) {
    const event = exchange("header-control-" + i, hash, session.created + i);
    event.responseHeaders = [
      { name: "Content-Type", value: "text/plain; charset=windows-1252" },
      { name: "X-Cached", value: "retained-only-after-validation" },
    ];
    await writeBatch({ session: session.id, producer: "header-controls", sequence: i, items: [
      { at: event.started, event },
      { at: event.started + 1, event: { kind: "http-headers", requestId: event.requestId,
        url: event.url, rawUrl: sameUrl ? event.rawUrl : origin + "/different", phase: "response", status,
        headers: [{ name: "content-type", value: "text/plain; charset=utf-8" }] } },
    ] }, { source: "debugger", frame: -1, document: "main", page: null });
  }
  const entries = (await har(await finishSession(session.id))).log.entries;
  assert.deepEqual(entries.map((entry) => entry.response.content.text), ["\u00e9", "\u00e9", "\u00c3\u00a9"]);
  assert.equal(entries[0]!.response.headers.filter((h) => h.name.toLowerCase() === "content-type").length, 1);
  assert(!entries[1]!.response.headers.some((h) => h.name === "X-Cached"));
  assert.equal(entries[2]!._rawCapture.wireStatus, undefined);
});
