import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  finishSession,
  startSession,
  writeBatch,
} from "../src/storage/database";
import { har } from "../src/export/har";
import type { Evidence, SourceContext } from "../src/core/protocol";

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
