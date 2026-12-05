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
  const first = await reader.read();
  assert(!first.done);
  const entry = JSON.parse(new TextDecoder().decode(first.value));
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
