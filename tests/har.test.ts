import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  finishSession,
  startSession,
  writeBatch,
} from "../src/storage/database";
import { har, harStream } from "../src/export/har";
import type { Evidence, Sample, SourceContext } from "../src/core/protocol";

test("HAR export preserves request phases and redacts query values", async () => {
  const session = await startSession(21, "https://example.test", false);
  const context: SourceContext = {
    source: "webRequest",
    frame: 0,
    document: "document-1",
    page: null,
  };
  const endpoint = {
    origin: "https://example.test",
    path: "/api/items/{id}",
    queryKeys: ["token", "page"],
    hashRoute: null,
  };
  const entries: Evidence[] = [
    {
      kind: "network",
      phase: "request",
      requestId: "request-1",
      method: "GET",
      resourceType: "xmlhttprequest",
      url: endpoint,
      status: null,
      fromCache: null,
      redirect: null,
      mime: null,
      size: null,
      error: null,
      headerNames: [],
    },
    {
      kind: "network",
      phase: "request-headers",
      requestId: "request-1",
      method: "GET",
      resourceType: "xmlhttprequest",
      url: endpoint,
      status: null,
      fromCache: null,
      redirect: null,
      mime: null,
      size: null,
      error: null,
      headerNames: ["accept"],
    },
    {
      kind: "network",
      phase: "headers",
      requestId: "request-1",
      method: "GET",
      resourceType: "xmlhttprequest",
      url: endpoint,
      status: 200,
      fromCache: false,
      redirect: null,
      mime: "application/json",
      size: 42,
      error: null,
      headerNames: ["content-type"],
    },
    {
      kind: "network",
      phase: "complete",
      requestId: "request-1",
      method: "GET",
      resourceType: "xmlhttprequest",
      url: endpoint,
      status: 200,
      fromCache: false,
      redirect: null,
      mime: "application/json",
      size: 42,
      error: null,
      headerNames: ["content-type"],
    },
  ];
  await writeBatch(
    {
      session: session.id,
      producer: "fixture",
      sequence: 0,
      items: entries.map((event, index) => ({
        at: 1_800_000_000_000 + index * 10,
        event,
      })),
    },
    context,
  );
  const completed = await finishSession(session.id);
  const archive = await har(completed);
  const entry = archive.log.entries[0]!;
  assert.equal(archive.log.version, "1.2");
  assert.equal(entry.request.method, "GET");
  assert.equal(
    entry.request.url,
    "https://example.test/api/items/{id}?token={redacted}&page={redacted}",
  );
  assert.deepEqual(entry.request.headers, [{ name: "accept", value: "" }]);
  assert.equal(entry.response.status, 200);
  assert.equal(entry.response.content.size, 42);
  assert.equal(entry.timings.wait, 20);
  assert.equal(entry._rawCapture.phases.length, 4);
  assert.match(entry.comment, /bodies were not captured/);
});

test("HAR deduplication consumes each nearby CDP match only once", async () => {
  const session = await startSession(22, "https://example.test", false);
  const at = 1_800_000_100_000;
  const url = {
    origin: "https://example.test",
    path: "/same",
    queryKeys: ["id"],
    hashRoute: null,
  };
  const rows: Sample[] = [
    ["web-a", at],
    ["web-b", at + 100],
  ].flatMap(([requestId, time]) => [
    {
      at: time as number,
      event: {
        kind: "network" as const,
        phase: "request" as const,
        requestId: requestId as string,
        method: "GET",
        resourceType: "fetch",
        url,
        status: null,
        fromCache: null,
        redirect: null,
        mime: null,
        size: null,
        error: null,
        headerNames: [],
      },
    },
    {
      at: (time as number) + 1,
      event: {
        kind: "network" as const,
        phase: "complete" as const,
        requestId: requestId as string,
        method: "GET",
        resourceType: "fetch",
        url,
        status: 200,
        fromCache: false,
        redirect: null,
        mime: "application/json",
        size: 2,
        error: null,
        headerNames: [],
      },
    },
  ]);
  rows.push({
    at: at + 50,
    event: {
      kind: "http",
      requestId: "debugger-a",
      url,
      rawUrl: "https://example.test/same?id=secret",
      method: "GET",
      resourceType: "Fetch",
      frameId: "frame",
      requestHeaders: [],
      responseHeaders: [],
      status: 200,
      statusText: "OK",
      protocol: "h2",
      mime: "application/json",
      requestBody: null,
      responseBody: null,
      requestBodyState: "empty",
      responseBodyState: "unavailable",
      started: at + 50,
      duration: 10,
      encoded: null,
      decoded: null,
      fromCache: false,
      fromServiceWorker: false,
      timing: {},
      initiator: "",
      error: null,
    },
  });
  rows.push({
    at: at + 1,
    event: {
      kind: "network", phase: "request", requestId: "earlier-web", method: "GET",
      resourceType: "fetch",
      url: { origin: "https://example.test", path: "/early", queryKeys: [], hashRoute: null },
      status: null, fromCache: null, redirect: null, mime: null, size: null,
      error: null, headerNames: [],
    },
  });
  await writeBatch(
    { session: session.id, producer: "har-matching", sequence: 0, items: rows },
    { source: "webRequest", frame: 0, document: "doc", page: null },
  );
  const completed = await finishSession(session.id);
  const entries = (await har(completed)).log.entries;
  assert.equal(entries.length, 3);
  assert.equal(entries.filter((entry) => entry._rawCapture.source === "debugger").length, 1);
  assert.equal(entries.filter((entry) => entry._rawCapture.source === undefined).length, 2);
  const reader = harStream(completed).getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    chunks.push(item.value);
  }
  const bytes = Buffer.concat(chunks);
  const streamed = JSON.parse(bytes.toString("utf8")) as {
    log: { entries: Array<{ startedDateTime: string }> };
  };
  const times = streamed.log.entries.map((entry) => Date.parse(entry.startedDateTime));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

test("metadata HAR retains response headers' MIME, size and status when terminal events omit them", async (t) => {
  for (const [terminal, size] of [["complete", 42], ["complete", 0], ["error", 42]] as const) {
    const session = await startSession(23, "https://example.test", false);
    t.after(() => finishSession(session.id));
    const base: Extract<Evidence, { kind: "network" }> = {
      kind: "network", phase: "request", requestId: "metadata-" + terminal,
      method: "GET", resourceType: "xmlhttprequest",
      url: { origin: session.origin, path: "/metadata", queryKeys: [], hashRoute: null },
      status: null, fromCache: null, redirect: null, mime: null, size: null,
      error: null, headerNames: [],
    };
    const at = Date.now();
    await writeBatch({ session: session.id, producer: "metadata", sequence: 0, items: [
      { at, event: base },
      { at: at + 10, event: { ...base, phase: "headers", status: 200,
        mime: "application/json", size, headerNames: ["content-type", "content-length"] } },
      { at: at + 20, event: { ...base, phase: terminal,
        status: terminal === "complete" ? 200 : null,
        error: terminal === "error" ? "net::ERR_ABORTED" : null } },
    ] }, { source: "webRequest", frame: 0, document: "metadata", page: null });
    const [entry] = (await har(await finishSession(session.id))).log.entries;
    assert(entry);
    assert.equal(entry.response.content.mimeType, "application/json", terminal);
    assert.equal(entry.response.content.size, size, terminal);
    assert.equal(entry.response.bodySize, size, terminal);
    assert.equal(entry.response.status, 200, terminal);
    assert.equal(entry._rawCapture.error, terminal === "error" ? "net::ERR_ABORTED" : "");
  }
});

test("HAR cache metadata stays schema-compatible and preserves observed hit, miss and unknown states", async (t) => {
  const session = await startSession(24, "https://example.test", false);
  t.after(() => finishSession(session.id));
  for (const [sequence, fromCache] of [true, false, null].entries()) {
    const event: Extract<Evidence, { kind: "network" }> = {
      kind: "network", phase: "complete", requestId: "cache-" + sequence,
      method: "GET", resourceType: "xmlhttprequest",
      url: { origin: session.origin, path: "/cache/" + sequence, queryKeys: [], hashRoute: null },
      status: 200, fromCache, redirect: null, mime: "text/plain", size: 0,
      error: null, headerNames: [],
    };
    await writeBatch({ session: session.id, producer: "cache-contract", sequence,
      items: [{ at: session.created + sequence, event }] },
    { source: "webRequest", frame: 0, document: "cache", page: null });
  }
  const completed = await finishSession(session.id);
  for (const archive of [await har(completed), await new Response(harStream(completed)).json()]) {
    assert.equal(archive.log.entries.length, 3);
    for (const entry of archive.log.entries)
      assert.deepEqual(entry.cache, {}, "HAR beforeRequest is a cache-entry object, not a cache-hit flag");
    assert.deepEqual(archive.log.entries.map((entry: { _rawCapture: { fromCache?: boolean | null } }) =>
      entry._rawCapture.fromCache), [true, false, null]);
  }
});
