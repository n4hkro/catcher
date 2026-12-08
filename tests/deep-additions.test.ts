import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { ResponseStreams } from "../src/capture/response-stream";
import { NetworkCapture, type CaptureIO } from "../src/capture/network";
import { collectFileSystem, fileSystemLimits } from "../src/capture/file-system";
import { collectGenerated, generatedLimits } from "../src/capture/generated";
import { DeclaredSourceMaps } from "../src/capture/source-maps";
import { LIMITS, evidenceSchema, type Evidence } from "../src/core/protocol";
import * as v from "valibot";
import { originalSources } from "../src/export/sources";

function fixture() {
  const events: Evidence[] = [], losses: string[] = [], files = new Map<string, Uint8Array>();
  const io: CaptureIO = {
    allows: (url) => { try { return new URL(url).origin === "https://fixture.test"; } catch { return false; } },
    send: async () => { throw Error("No buffered browser body"); },
    emit: async (e) => { v.parse(evidenceSchema, e); events.push(e); },
    loss: async (code) => { losses.push(code); },
    save: async (_url, _mime, bytes) => {
      const hash = createHash("sha256").update(bytes).digest("hex"); files.set(hash, bytes); return hash;
    },
  };
  return { io, events, losses, files };
}

test("unavailable source maps retain the requested URL and HTTP error for diagnosis", async () => {
  const f = fixture();
  const maps = new DeclaredSourceMaps(f.io, async () => new Response("missing", { status: 404 }));
  await maps.capture("app.js.map", "https://fixture.test/assets/app.js");
  const diagnostic = f.events.find((event) => event.kind === "diagnostic");
  assert.equal(diagnostic?.code, "source-map-unavailable");
  assert.equal(diagnostic?.rawUrl, "https://fixture.test/assets/app.js.map");
  assert.match(diagnostic?.detail ?? "", /HTTP 404/);
});

test("unfinished fetch preserves the initial buffer before racing chunks and separates target request IDs", async () => {
  const f = fixture();
  let initial!: (value: { bufferedData: string }) => void;
  f.io.send = async <T>(method: string, _params?: object, target?: string) => {
    assert.equal(method, "Network.streamResourceContent");
    return (target === "child" ? { bufferedData: "AP+A" } : await new Promise<{ bufferedData: string }>((resolve) => { initial = resolve; })) as T;
  };
  const capture = new NetworkCapture(f.io);
  for (const target of ["", "child"]) {
    capture.handle("Network.requestWillBeSent", { requestId: "same", request: { url: "https://fixture.test/stream", method: "GET", headers: {} },
      type: "Fetch", timestamp: 10, wallTime: Date.now() / 1000, initiator: { type: "script" } }, target);
    capture.handle("Network.responseReceived", { requestId: "same", response: { status: 200, headers: {}, mimeType: "application/x-ndjson" } }, target);
  }
  capture.handle("Network.dataReceived", { requestId: "same", data: Buffer.from("second").toString("base64") });
  initial({ bufferedData: Buffer.from("first").toString("base64") });
  await capture.stop();
  const http = f.events.filter((e) => e.kind === "http");
  assert.equal(http.length, 2);
  assert(http.every((e) => e.responseBodyState === "partial"));
  assert.notEqual(http[0]!.requestId, http[1]!.requestId);
  const bodies = http.map((e) => f.files.get(e.responseBody!)!);
  assert(bodies.some((b) => Buffer.from(b).toString() === "firstsecond"));
  assert(bodies.some((b) => [...b].join(",") === "0,255,128"));
});

test("response stream retains a bounded contiguous prefix, rejects excess streams and releases capacity", async () => {
  const f = fixture();
  f.io.send = async <T>() => ({ bufferedData: "" }) as T;
  const streams = new ResponseStreams(f.io);
  const active = Array.from({ length: LIMITS.responseStreams }, () => streams.begin("id", "")!);
  assert.equal(streams.begin("overflow", ""), undefined);
  const first = active[0]!;
  await first.ready;
  streams.append(first, Buffer.alloc(LIMITS.asset + 20, 65).toString("base64"));
  streams.append(first, "Qg==");
  const bytes = await streams.read(first);
  assert.equal(bytes?.length, LIMITS.asset);
  assert.equal(bytes!.every((b) => b === 65), true);
  assert.equal(first.truncated, true);
  assert(f.losses.includes("cdp-response-stream-size"));
  for (const buffer of active) streams.release(buffer);
  const reused = streams.begin("reused", "")!;
  assert(reused); await reused.ready;
  streams.append(reused, "AQID");
  assert.deepEqual([...(await streams.read(reused))!], [1, 2, 3]);
  streams.release(reused);
});

test("OPFS snapshot retains nested binary files and empty directories while bounding unreadable and large files", async () => {
  const file = (name: string, bytes: number[]) => ({ name, kind: "file", getFile: async () => new File([new Uint8Array(bytes)], name) });
  const dir = (name: string, entries: unknown[]) => ({ name, kind: "directory", async *values() { yield* entries; } });
  const root = dir("", [dir("nested", [file("data.sqlite", [0, 255, 128])]), dir("empty", []),
    { name: "locked", kind: "file", getFile: async () => { throw Error("locked"); } },
    file("large", new Array(30).fill(1)), file("after", [9])]);
  Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "https://fixture.test/" } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => root } } });
  const state = await collectFileSystem({ ...fileSystemLimits, fileBytes: 10 });
  assert.equal(state.complete, false);
  assert.equal(state.entries.find((e) => e.path.join("/") === "nested/data.sqlite")!.base64, "AP+A");
  assert.equal(state.entries.find((e) => e.path[0] === "empty")!.state, "directory");
  assert.equal(state.entries.find((e) => e.path[0] === "large")!.state, "oversize");
  assert.equal(state.entries.find((e) => e.path[0] === "locked")!.state, "unavailable");
  assert.equal(state.entries.find((e) => e.path[0] === "after")!.base64, "CQ==");
  const limited = await collectFileSystem({ ...fileSystemLimits, entries: 1 });
  assert.equal(limited.entries.length, 1); assert.equal(limited.complete, false);
});

test("OPFS deadlines bound stuck directory enumeration and expired snapshots never open the filesystem", async () => {
  let opens = 0;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => {
    opens++; return { values: () => ({ next: () => new Promise(() => {}) }) };
  } } } });
  const expired = await collectFileSystem({ ...fileSystemLimits, milliseconds: -1 });
  assert.equal(opens, 0); assert.equal(expired.complete, false);
  const stuck = await collectFileSystem({ ...fileSystemLimits, milliseconds: 20 });
  assert.equal(stuck.complete, false); assert(stuck.errors.some((e) => e.includes("timeout")));
});

test("generated resources read data URLs and canvas pixels without fetching HTTP links", async () => {
  const dom = new JSDOM('<canvas width="2" height="2"></canvas><a href="data:text/plain,embedded-fixture">data</a><img src="https://fixture.test/never-fetch">', { url: "https://fixture.test/" });
  for (const key of ["document", "location", "NodeFilter", "HTMLCanvasElement", "HTMLImageElement", "HTMLMediaElement"] as const)
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  dom.window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,AQID";
  const state = await collectGenerated(generatedLimits);
  assert.equal(state.complete, true);
  assert.deepEqual(state.files.map((f) => [f.kind, f.base64]), [["canvas", "AQID"], ["embedded-resource", Buffer.from("embedded-fixture").toString("base64")]]);
  dom.window.HTMLCanvasElement.prototype.toDataURL = () => { throw Error("tainted"); };
  const tainted = await collectGenerated(generatedLimits);
  assert.equal(tainted.complete, false); assert(tainted.errors.some((e) => e.includes("tainted")));
  dom.window.close();
});

test("declared source maps preserve inline originals, deduplicate loads and exclude foreign origins and redirects", async () => {
  const f = fixture();
  const map = JSON.stringify({ version: 3, sources: ["app.ts"], sourcesContent: ["const original = 42;"], names: [], mappings: "" });
  const requests: string[] = [];
  const maps = new DeclaredSourceMaps(f.io, (async (url, options) => {
    assert.equal(options?.redirect, "error"); requests.push(String(url)); return new Response(map);
  }) as typeof fetch);
  await maps.capture("app.js.map", "https://fixture.test/assets/app.js");
  await maps.capture("app.js.map", "https://fixture.test/assets/app.js");
  await maps.capture("https://excluded.test/app.map", "https://fixture.test/assets/app.js");
  await maps.capture("data:application/json;base64," + Buffer.from(map).toString("base64"), "https://fixture.test/app.js");
  assert.deepEqual(requests, ["https://fixture.test/assets/app.js.map"]);
  assert.equal(f.files.size, 1);
  assert.equal(Buffer.from([...f.files.values()][0]!).toString(), map);
  assert(f.losses.includes("source-map-origin-excluded"));
});

test("original source export handles indexed maps, absent content and hostile names within a file budget", () => {
  const sources = originalSources({ version: 3, sections: [
    { map: { version: 3, sources: ["../../CON.ts", "webpack:///x/%2e%2e%2foutside.ts", "missing.ts"],
      sourcesContent: ["export const a = 1;", "export const b = 2;", null] } },
    { url: "https://foreign.test/chunk.map" },
  ] }, "a".repeat(64), 1);
  assert.deepEqual(sources.map((s) => s.state), ["embedded", "limit", "not-embedded", "external-section"]);
  assert.equal(sources[0]!.content, "export const a = 1;");
  assert.equal(sources[0]!.source, "../../CON.ts");
  assert(!sources[0]!.file!.split("/").includes(".."));
  assert(!sources[0]!.file!.includes("\\"));
});

test("original source filenames remain portable after shortening long names", () => {
  const names = ["a".repeat(63) + ".tail.ts", ".".repeat(64) + "tail.ts", "../CON.ts"];
  const sources = originalSources({ version: 3, sources: names,
    sourcesContent: names.map(() => "export const fixture = true;") }, "b".repeat(64), 3);
  assert.equal(sources.length, 3);
  assert.equal(new Set(sources.map((source) => source.file)).size, 3);
  for (const source of sources) {
    assert.equal(source.state, "embedded");
    assert(source.file);
    for (const component of source.file.split("/")) {
      assert(!/[. ]$/.test(component), "Nonportable shortened source filename: " + component);
      assert(!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(component));
    }
  }
});
