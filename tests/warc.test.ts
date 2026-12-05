import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { WARCParser } from "warcio";
import { changeSession, finishSession, saveAsset, startSession, writeBatch } from "../src/storage/database";
import { LIMITS, type HttpExchange, type Session } from "../src/core/protocol";
import { endpoint } from "../src/core/urls";
import { warcStream } from "../src/export/warc";

function exchange(session: Session, url: string, hash: string): HttpExchange {
  return {
    kind: "http", requestId: "observed", rawUrl: url, url: endpoint(url)!,
    method: "GET", resourceType: "Fetch", frameId: "main",
    requestHeaders: [], responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
    status: 200, statusText: "OK", protocol: "h2", mime: "text/plain",
    requestBody: null, responseBody: hash, requestBodyState: "empty", responseBodyState: "captured",
    started: session.created, duration: 1, encoded: 4, decoded: 4,
    fromCache: false, fromServiceWorker: false, timing: {}, initiator: "", error: null,
  };
}

async function archive(session: Session) {
  const entries = [];
  for await (const record of WARCParser.iterRecords(warcStream(session)))
    entries.push({ type: record.warcType, url: record.warcTargetURI,
      body: Buffer.from(await record.readFully(true)).toString() });
  return entries;
}

test("WARC retains a distinct response URL when identical bytes have an HTTP record only for another URL", async (t) => {
  const session = await startSession(905, "https://warc.test", false, true);
  t.after(() => finishSession(session.id));
  const firstUrl = session.origin + "/first", orphanUrl = session.origin + "/orphan";
  const bytes = new TextEncoder().encode("same");
  const hash = await saveAsset(session.id, firstUrl, "text/plain", bytes,
    session.tab, "debugger", undefined, { purpose: "response", requestId: "observed" });
  assert(hash);
  await writeBatch({ session: session.id, producer: "warc", sequence: 0,
    items: [{ at: session.created, event: exchange(session, firstUrl, hash) }] },
  { source: "debugger", frame: -1, document: "main", page: null });
  // A final asset observation can fit while its subsequent HTTP event exceeds the event budget.
  await changeSession(session.id, (state) => { state.count = LIMITS.events - 1; });
  assert.equal(await saveAsset(session.id, orphanUrl, "text/plain", bytes,
    session.tab, "debugger", undefined, { purpose: "response", requestId: "orphan" }), hash);
  await writeBatch({ session: session.id, producer: "warc", sequence: 1,
    items: [{ at: session.created + 1, event: { ...exchange(session, orphanUrl, hash), requestId: "orphan" } }] },
  { source: "debugger", frame: -1, document: "main", page: null });
  const completed = await finishSession(session.id);
  assert.equal(completed.assetCount, 1);
  assert.equal(completed.losses["event-limit"], 1);
  const entries = await archive(completed);
  assert.deepEqual(entries.filter((entry) => entry.type !== "warcinfo").map(({ type, url }) => ({ type, url })), [
    { type: "request", url: firstUrl }, { type: "response", url: firstUrl },
    { type: "resource", url: orphanUrl },
  ]);
  assert.equal(entries.find((entry) => entry.url === orphanUrl)?.body, "same");
});

test("WARC deduplication distinguishes request and response representations sharing a URL and hash", async (t) => {
  const session = await startSession(906, "https://warc.test", false, true);
  t.after(() => finishSession(session.id));
  const url = session.origin + "/same-url", bytes = new TextEncoder().encode("same");
  const hash = await saveAsset(session.id, url, "text/plain", bytes,
    session.tab, "debugger", undefined, { purpose: "response", requestId: "observed" });
  assert(hash);
  await saveAsset(session.id, url, "text/plain", bytes,
    session.tab, "debugger", undefined, { purpose: "request", requestId: "unfinished-upload" });
  await writeBatch({ session: session.id, producer: "warc", sequence: 0,
    items: [{ at: session.created, event: exchange(session, url, hash) }] },
  { source: "debugger", frame: -1, document: "main", page: null });
  const entries = await archive(await finishSession(session.id));
  assert.deepEqual(entries.map((entry) => entry.type), ["warcinfo", "request", "response", "resource"]);
  assert.equal(entries.at(-1)?.body, "same");
});

test("WARC suppresses an asset only when its HTTP body was actually serialized", async (t) => {
  const session = await startSession(907, "https://warc.test", false, true);
  t.after(() => finishSession(session.id));
  const url = session.origin + "/missing-status";
  const hash = await saveAsset(session.id, url, "text/plain", new TextEncoder().encode("same"),
    session.tab, "debugger", undefined, { purpose: "response" });
  assert(hash);
  await writeBatch({ session: session.id, producer: "warc", sequence: 0,
    items: [{ at: session.created, event: { ...exchange(session, url, hash), status: null } }] },
  { source: "debugger", frame: -1, document: "main", page: null });
  const entries = await archive(await finishSession(session.id));
  assert.deepEqual(entries.map((entry) => entry.type), ["warcinfo", "request", "resource"]);
  assert.equal(entries.at(-1)?.body, "same");
});
