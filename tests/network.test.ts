import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import "fake-indexeddb/auto";
import * as v from "valibot";
import type { Protocol } from "devtools-protocol";
import { NetworkCapture, type CaptureIO } from "../src/capture/network";
import { scopedSnapshot } from "../src/capture/snapshot";
import {
  evidenceSchema,
  LIMITS,
  type Evidence,
  type HttpExchange,
} from "../src/core/protocol";
import {
  active,
  changeSession,
  finishSession,
  saveAsset,
  startSession,
  writeBatch,
} from "../src/storage/database";
import { harStream } from "../src/export/har";
import { warcStream } from "../src/export/warc";
import { WARCParser } from "warcio";

const origin = "https://capture.test";
function fixture() {
  const events: Evidence[] = [],
    files = new Map<string, Uint8Array>(),
    losses: string[] = [],
    calls: string[] = [];
  const responses = new Map<string, { body: string; base64Encoded: boolean }>();
  const io: CaptureIO = {
    allows: (url) =>
      url.startsWith(origin + "/") || url.startsWith("wss://capture.test/"),
    send: async <T>(method: string, params?: object, target = "") => {
      const id = (params as { requestId: string }).requestId;
      calls.push(method + ":" + id);
      if (method === "Network.getRequestPostData")
        return { postData: "fallback-data" } as T;
      const response = responses.get(target + ":" + id);
      if (!response) throw Error("evicted body");
      return response as T;
    },
    emit: async (event) => {
      v.parse(evidenceSchema, event);
      events.push(event);
    },
    save: async (_url, _mime, bytes) => {
      const hash = createHash("sha256").update(bytes).digest("hex");
      files.set(hash, bytes);
      return hash;
    },
    loss: async (code) => {
      losses.push(code);
    },
  };
  const capture = new NetworkCapture(io);
  function request(
    id: string,
    path: string,
    target = "",
    extras: Partial<Protocol.Network.Request> = {},
  ) {
    capture.handle(
      "Network.requestWillBeSent",
      {
        requestId: id,
        request: { url: origin + path, method: "GET", headers: {}, ...extras },
        frameId: "frame",
        type: "Fetch",
        timestamp: 10,
        wallTime: Date.now() / 1000,
        initiator: { type: "script" },
      },
      target,
    );
  }
  function response(
    id: string,
    target = "",
    extras: Partial<Protocol.Network.Response> = {},
  ) {
    capture.handle(
      "Network.responseReceived",
      {
        requestId: id,
        response: {
          url: origin + "/api",
          mimeType: "application/json",
          status: 200,
          statusText: "OK",
          protocol: "h2",
          headers: {},
          ...extras,
        },
      },
      target,
    );
  }
  function finish(id: string, target = "") {
    capture.handle(
      "Network.loadingFinished",
      { requestId: id, timestamp: 10.2, encodedDataLength: 24 },
      target,
    );
  }
  return {
    capture,
    io,
    events,
    files,
    losses,
    responses,
    calls,
    request,
    response,
    finish,
  };
}

test("CDP correlates redirect hops and target IDs, captures binary and post bodies, and reports unavailable responses", async () => {
  const f = fixture();
  f.request("same", "/api?v=1");
  f.capture.handle("Network.requestWillBeSent", {
    requestId: "same",
    request: { url: origin + "/api?v=2", method: "GET", headers: {} },
    redirectResponse: {
      status: 302,
      statusText: "Found",
      headers: { location: "/api?v=2" },
      mimeType: "text/plain",
    },
    timestamp: 10.1,
    wallTime: Date.now() / 1000,
    initiator: { type: "other" },
  });
  f.responses.set(":same", { body: '{"version":2}', base64Encoded: false });
  f.response("same");
  f.finish("same");
  f.request("same", "/binary", "child");
  f.responses.set("child:same", {
    body: Buffer.from([0, 255, 128, 10]).toString("base64"),
    base64Encoded: true,
  });
  f.response("same", "child", { mimeType: "application/octet-stream" });
  f.finish("same", "child");
  f.request("post:with:colons", "/echo", "", {
    method: "POST",
    hasPostData: true,
  });
  f.response("post:with:colons");
  f.finish("post:with:colons");
  f.request("empty", "/empty");
  f.response("empty", "", { status: 204 });
  f.finish("empty");
  f.request("outside", "/ignored", "", { url: "https://other.test/private" });
  f.finish("outside");
  await f.capture.stop();
  const http = f.events.filter((e): e is HttpExchange => e.kind === "http");
  assert.equal(http.length, 5);
  assert.equal(new Set(http.map((e) => e.requestId)).size, 5);
  assert.equal(
    http.find((e) => e.rawUrl.endsWith("v=1"))?.responseBodyState,
    "redirect",
  );
  const binary = http.find((e) => e.rawUrl.endsWith("/binary"))!;
  assert.deepEqual([...f.files.get(binary.responseBody!)!], [0, 255, 128, 10]);
  const post = http.find((e) => e.method === "POST")!;
  assert.equal(
    new TextDecoder().decode(f.files.get(post.requestBody!)),
    "fallback-data",
  );
  assert(f.calls.includes("Network.getRequestPostData:post:with:colons"));
  assert.equal(post.responseBodyState, "unavailable");
  assert.equal(http.find((e) => e.status === 204)?.responseBodyState, "empty");
  assert(f.losses.includes("cdp-response-body-unavailable"));
  assert(!JSON.stringify(f.events).includes("other.test"));
});

test("named SSE and both WebSocket directions persist before an unfinished stream closes", async () => {
  const f = fixture();
  f.request("sse", "/events");
  f.capture.handle("Network.eventSourceMessageReceived", {
    requestId: "sse",
    eventName: "custom-update",
    eventId: "event-7",
    data: "named payload",
    timestamp: 10.1,
  });
  f.capture.handle("Network.webSocketCreated", {
    requestId: "ws",
    url: "wss://capture.test/socket",
  });
  f.capture.handle("Network.webSocketFrameSent", {
    requestId: "ws",
    response: { opcode: 1, payloadData: "outgoing" },
  });
  f.capture.handle("Network.webSocketFrameReceived", {
    requestId: "ws",
    response: { opcode: 2, payloadData: "AP8=" },
  });
  f.capture.handle("Network.webSocketClosed", { requestId: "ws" });
  await f.capture.stop();
  const stream = f.events.filter((e) => e.kind === "stream");
  assert.equal(stream.length, 5);
  assert(stream.every((e) => e.complete));
  assert(stream.some((e) => e.transport === "websocket" && e.action === "close"));
  assert(
    stream.some((e) => e.name === "custom-update" && e.eventId === "event-7"),
  );
  assert(stream.some((e) => e.direction === "sent"));
  const binary = stream.find((e) => e.opcode === 2)!;
  assert.deepEqual([...f.files.get(binary.body!)!], [0, 255]);
  assert(
    f.events.some(
      (e) => e.kind === "http" && e.responseBodyState === "unavailable",
    ),
  );
  assert(f.losses.includes("cdp-request-unfinished"));
});

test("DOM snapshot filtering removes excluded documents, string values and document references", () => {
  const strings = [
    origin + "/",
    "allowed",
    "https://other.test/",
    "forbidden-sentinel",
    "DIV",
    "",
    "closed",
  ];
  const doc = (url: number, text: number) => ({
    documentURL: url,
    title: text,
    baseURL: url,
    contentLanguage: 5,
    encodingName: 5,
    publicId: 5,
    systemId: 5,
    frameId: text,
    nodes: {
      nodeName: [4],
      nodeValue: [text],
      inputValue: { index: [0], value: [text] },
      shadowRootType: { index: [0], value: [6] },
      contentDocumentIndex: { index: [0], value: [1] },
    },
    layout: {
      nodeIndex: [0],
      styles: [[5]],
      bounds: [[0, 0, 1, 1]],
      text: [text],
      stackingContexts: { index: [] },
    },
    textBoxes: { layoutIndex: [], bounds: [], start: [], length: [] },
  });
  const snapshot = {
    strings,
    documents: [doc(0, 1), doc(2, 3)],
  } as Protocol.DOMSnapshot.CaptureSnapshotResponse;
  const scoped = scopedSnapshot(snapshot, (url) => url.startsWith(origin));
  assert.equal(scoped.documents.length, 1);
  assert(!JSON.stringify(scoped).includes("forbidden-sentinel"));
  assert(!JSON.stringify(scoped).includes("other.test"));
  assert.deepEqual(scoped.documents[0]!.nodes.contentDocumentIndex?.value, []);
  assert.equal(
    scoped.strings[scoped.documents[0]!.nodes.inputValue!.value[0]!],
    "allowed",
  );
});

test("CDP records size and quota gaps while preserving request metadata and frame detach state", async () => {
  const f = fixture();
  f.request("large", "/large");
  f.responses.set(":large", {
    body: "€".repeat(Math.floor(LIMITS.asset / 3) + 1),
    base64Encoded: false,
  });
  f.response("large");
  f.finish("large");
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  f.io.save = async () => null;
  f.request("budget", "/budget");
  f.responses.set(":budget", { body: "{}", base64Encoded: false });
  f.response("budget");
  f.finish("budget");
  f.request("gone", "/gone", "child");
  f.capture.detach("child");
  await f.capture.stop();
  const http = f.events.filter((e) => e.kind === "http");
  assert.equal(
    http.find((e) => e.rawUrl.endsWith("/large"))?.responseBodyState,
    "oversize",
  );
  assert.equal(
    http.find((e) => e.rawUrl.endsWith("/budget"))?.responseBodyState,
    "budget",
  );
  assert.equal(
    http.find((e) => e.rawUrl.endsWith("/gone"))?.error,
    "Frame target detached",
  );
  assert(f.losses.includes("cdp-response-size"));
});

test("deep artifacts survive stopping and round-trip HAR and decoded WARC HTTP records", async () => {
  const s = await startSession(85, origin, false, true);
  const f = fixture();
  f.io.save = (url, mime, bytes, purpose, requestId) =>
    saveAsset(s.id, url, mime, bytes, s.tab, "debugger", undefined, {
      purpose,
      requestId,
    });
  f.io.emit = async (event) => {
    await writeBatch(
      {
        session: s.id,
        producer: "cdp",
        sequence: 0,
        items: [{ at: Date.now(), event }],
      },
      { source: "debugger", frame: -1, document: "frame", page: null },
      false,
    );
  };
  f.request("json", "/api?variant=1", "", {
    method: "POST",
    postData: '{"input":1}',
    headers: { "Content-Type": "application/json" },
  });
  const responseText = '{"result":"Əla"}';
  f.responses.set(":json", { body: responseText, base64Encoded: false });
  f.response("json", "", {
    headers: {
      "Content-Type": "application/json; charset=windows-1251",
      "Content-Encoding": "gzip",
      "Content-Length": "99",
    },
  });
  f.finish("json");
  await f.capture.stop();
  const session = await active();
  assert(session);
  await changeSession(s.id, (x) => {
    x.status = "stopping";
  });
  assert(
    await saveAsset(
      s.id,
      origin + "/api?variant=1",
      "application/json",
      new TextEncoder().encode(responseText),
      s.tab,
      "debugger",
      undefined,
      { purpose: "response" },
    ),
  );
  const ended = await finishSession(session.id);
  const har = await new Response(harStream(ended)).json();
  assert.equal(har.log.entries[0].request.url, origin + "/api?variant=1");
  assert.equal(har.log.entries[0].request.postData.text, '{"input":1}');
  assert.equal(har.log.entries[0].response.content.text, responseText);
  const warc = [];
  for await (const r of WARCParser.iterRecords(warcStream(ended))) {
    const body = await r.readFully(true);
    warc.push({
      type: r.warcType,
      url: r.warcTargetURI,
      headers: r.httpHeaders?.headers,
      body: new TextDecoder().decode(body),
    });
  }
  assert.deepEqual(
    warc.map((r) => r.type),
    ["warcinfo", "request", "response"],
  );
  assert.equal(warc[2]!.url, origin + "/api?variant=1");
  assert.equal(warc[2]!.body, responseText);
  assert.equal(warc[2]!.headers?.get("content-encoding"), null);
  assert.equal(
    warc[2]!.headers?.get("content-length"),
    String(Buffer.byteLength(responseText)),
  );
  assert.equal(
    warc[2]!.headers?.get("content-type"),
    "application/json; charset=utf-8",
  );
});

test("CDP stops emitting SSE and WebSocket observations when their origin is revoked", async () => {
  const f = fixture();
  f.request("revoked-sse", "/events");
  f.capture.handle("Network.webSocketCreated", {
    requestId: "revoked-ws", url: "wss://capture.test/socket",
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const before = f.events.length;
  let saves = 0;
  const save = f.io.save;
  f.io.save = async (...args) => {
    saves++;
    return f.io.allows(args[0]) ? save(...args) : null;
  };
  f.io.allows = () => false;
  f.capture.handle("Network.eventSourceMessageReceived", {
    requestId: "revoked-sse", eventName: "private-update", eventId: "after-revoke", data: "private-sse",
  });
  f.capture.handle("Network.webSocketFrameReceived", {
    requestId: "revoked-ws", response: { opcode: 1, payloadData: "private-ws" },
  });
  f.capture.handle("Network.webSocketFrameError", { requestId: "revoked-ws" });
  f.capture.handle("Network.webSocketClosed", { requestId: "revoked-ws" });
  await f.capture.stop();
  assert.equal(f.events.length, before, "Revoked streams must not append raw URLs, message IDs or other metadata");
  assert.equal(saves, 0, "Revoked stream bytes must not reach the persistence boundary");
});

test("CDP rechecks HTTP authorization after an asynchronous response body read", async () => {
  const f = fixture();
  let resolve!: (body: { body: string; base64Encoded: boolean }) => void;
  const body = new Promise<{ body: string; base64Encoded: boolean }>((done) => { resolve = done; });
  f.io.send = async <T>(method: string) => {
    if (method === "Network.getResponseBody") return await body as T;
    throw Error("Streaming unavailable in fixture");
  };
  const save = f.io.save;
  f.io.save = async (...args) => f.io.allows(args[0]) ? save(...args) : null;
  f.request("revoked-http", "/private?fixture=before-revoke");
  f.response("revoked-http");
  f.finish("revoked-http");
  f.io.allows = () => false;
  resolve({ body: "private-http", base64Encoded: false });
  await f.capture.stop();
  assert.equal(f.events.filter((event) => event.kind === "http").length, 0);
  assert.equal(f.files.size, 0);
});
