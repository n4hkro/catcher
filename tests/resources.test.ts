import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { BrowserResources } from "../src/capture/resources";
import { readCachedResource } from "../src/capture/cached-resource";
import type { CaptureIO } from "../src/capture/network";
import { sitePath } from "../src/export/site";
import { endpoint } from "../src/core/urls";
import "fake-indexeddb/auto";
import * as v from "valibot";
import { evidenceSchema, type Evidence } from "../src/core/protocol";
import { startSession, writeBatch, finishSession, records } from "../src/storage/database";
import { coverage } from "../src/export/report";
import { summarize } from "../cli/analyze";

test("cache-only recovery excludes controlled/navigated/foreign frames and bounds actual streamed bytes", async () => {
  const origin = "https://cached.test", url = origin + "/asset";
  let calls = 0;
  const run = (location: object, navigator: object, body = new Uint8Array([0, 255, 128]), status = 200) => vm.runInNewContext(
    `(${readCachedResource.toString()})(${JSON.stringify(url)},${JSON.stringify(origin + "/")},4)`, {
      location, navigator, URL, AbortSignal, Uint8Array, btoa,
      __name: (fn: Function) => fn,
      fetch: async (_url: string, options: RequestInit) => {
        calls++;
        assert.equal(options.cache, "only-if-cached");
        assert.equal(options.mode, "same-origin");
        assert.equal(options.redirect, "error");
        return new Response(body, { status });
      },
    });
  const location = { href: origin + "/", origin };
  await assert.rejects(run(location, { serviceWorker: { controller: {} } }));
  await assert.rejects(run({ ...location, href: origin + "/navigated" }, {}));
  await assert.rejects(run({ ...location, origin: "https://foreign.test" }, {}));
  assert.equal(calls, 0);
  assert.equal((await run(location, {})).content, "AP+A");
  await assert.rejects(run(location, {}, new Uint8Array(5)), /size limit/);
  await assert.rejects(run(location, {}, new Uint8Array(0), 504), /cache miss/);
  assert.equal(calls, 3, "A cache miss must not trigger a second fetch");
});

test("renderer recovery excludes disallowed frames and resources and performs only browser reads", async () => {
  const origin = "https://resource.test";
  const calls: Array<{ method: string; params: object | undefined; target: string | undefined }> = [];
  const files: Uint8Array[] = [];
  const io: CaptureIO = {
    allows: (url) => { try { return new URL(url).origin === origin; } catch { return false; } },
    send: async <T>(method: string, params?: object, target?: string) => {
      calls.push({ method, params, target });
      if (method === "Page.getResourceTree") return { frameTree: {
        frame: { id: "main", url: origin + "/", securityOrigin: origin, mimeType: "text/html" },
        resources: [{ url: origin + "/a.bin", mimeType: "application/octet-stream" },
          { url: "https://excluded.test/asset", mimeType: "text/plain" }],
        childFrames: [{ frame: { id: "excluded", url: "https://excluded.test/", securityOrigin: "https://excluded.test", mimeType: "text/html" },
          resources: [{ url: origin + "/from-excluded", mimeType: "text/plain" }] }],
      } } as T;
      assert.equal(method, "Page.getResourceContent");
      return { content: "AP+A", base64Encoded: true } as T;
    },
    save: async (_url, _mime, bytes) => { files.push(bytes); return "stored"; },
    loss: async () => assert.fail("unexpected coverage loss"), emit: async () => {},
  };
  await new BrowserResources(io).renderer("frame-session");
  assert.equal(calls.length, 3);
  assert(calls.every((c) => c.target === "frame-session"));
  assert.deepEqual(files.map((b) => [...b]), [[0, 255, 128], [0, 255, 128]]);
  assert(!JSON.stringify(calls).includes("excluded.test/asset"));
  assert(!JSON.stringify(calls).includes("from-excluded"));
});

test("cache recovery preserves Vary headers, binary bodies and missing body states", async () => {
  const origin = "https://cache.test";
  const saved = new Map<string, Uint8Array>();
  const losses: string[] = [];
  const io: CaptureIO = {
    allows: (url) => url.startsWith(origin), emit: async () => {},
    loss: async (code) => { losses.push(code); },
    save: async (_url, _mime, bytes, purpose) => {
      saved.set(purpose, bytes); return "body-hash";
    },
    send: async <T>(method: string, params?: object) => {
      if (method === "CacheStorage.requestCacheNames") return { caches: [{ cacheId: "cache", cacheName: "offline" }] } as T;
      if (method === "CacheStorage.requestEntries") return { returnCount: 3, cacheDataEntries: [
        { requestURL: origin + "/variant", requestHeaders: [{ name: "Accept-Language", value: "az" }], responseHeaders: [] },
        { requestURL: origin + "/missing", requestHeaders: [], responseHeaders: [] },
        { requestURL: "https://excluded.test/data", requestHeaders: [{ name: "Secret", value: "excluded-header" }], responseHeaders: [] },
      ] } as T;
      assert.equal(method, "CacheStorage.requestCachedResponse");
      const p = params as { requestURL: string; requestHeaders: unknown[] };
      if (p.requestURL.endsWith("missing")) throw Error("evicted");
      assert.deepEqual(p.requestHeaders, [{ name: "Accept-Language", value: "az" }]);
      return { response: { body: "AP+A" } } as T;
    },
  };
  await new BrowserResources(io).caches(origin);
  assert.deepEqual([...saved.get("cache-response")!], [0, 255, 128]);
  const index = JSON.parse(new TextDecoder().decode(saved.get("storage")));
  assert.equal(index.complete, false);
  assert.equal(index.cacheEntries[0].complete, true);
  assert.deepEqual(index.cacheEntries[0].entries.map((e: { bodyState: string }) => e.bodyState), ["captured", "unavailable", "origin-excluded"]);
  assert(!JSON.stringify(index).includes("excluded-header"));
  assert.deepEqual(losses, ["cache-body-unavailable"]);
});

test("failed renderer reads retain URLs, frame/session IDs and browser errors and distinguish retries from unique URLs", async () => {
  const origin = "https://resource.test";
  const session = await startSession(54, origin, false, true);
  const emitted: Evidence[] = [];
  const io: CaptureIO = {
    allows: (url) => { try { return new URL(url).origin === origin; } catch { return false; } },
    send: async <T>(method: string) => {
      if (method === "Page.getResourceTree") return { frameTree: {
        frame: { id: "main", url: origin + "/", securityOrigin: origin, mimeType: "text/html" },
        resources: [{ url: origin + "/font.woff2?v=one", mimeType: "font/woff2", type: "Font" }],
      } } as T;
      throw Error("No resource with given URL found");
    },
    emit: async (event) => {
      v.parse(evidenceSchema, event);
      emitted.push(event);
      await writeBatch({ session: session.id, producer: "debugger", sequence: 0,
        items: [{ at: Date.now(), event }] }, { source: "debugger", frame: -1, document: "", page: null }, false);
    },
    save: async () => assert.fail("Failed reads must not save content"),
    loss: async () => assert.fail("Detailed diagnostics must count the loss exactly once"),
  };
  try {
    const capture = new BrowserResources(io);
    await capture.renderer("frame-target");
    await capture.renderer("frame-target");
    const finished = await finishSession(session.id);
    const report = await coverage(finished);
    assert.equal(finished.losses["renderer-resource-unavailable"], 4);
    assert.equal(emitted.length, 4);
    const diagnostics = emitted.filter((e) => e.kind === "diagnostic");
    assert(diagnostics.every((e) => e.frameId === "main" && e.targetSession === "frame-target" &&
      e.detail?.includes("No resource with given URL found") && e.url?.origin === origin));
    assert.equal(report.rendererResources.failedReadAttempts, 4);
    assert.equal(report.rendererResources.detailedFailedReadAttempts, 4);
    assert.equal(report.rendererResources.distinctFailedUrls, 2);
    assert(report.rendererResources.failures.every((f) => f.attempts === 2 && f.errors.length === 1));
    assert(report.rendererResources.failures.some((f) => f.rawUrl === origin + "/font.woff2?v=one"));
    const stored = [];
    for await (const row of records(session.id)) stored.push(row);
    assert.equal(stored.length, 4);
    const analyzed = summarize({ records: stored }).coverage.diagnostics as Array<{ rawUrl: string; detail: string; frameId: string }>;
    assert.equal(analyzed.length, 4);
    assert(analyzed.some((e) => e.rawUrl === origin + "/font.woff2?v=one" && e.detail.includes("No resource with given URL found") && e.frameId === "main"));
    const legacy = await coverage({ ...finished, losses: { "renderer-resource-unavailable": 15 } });
    assert.equal(legacy.rendererResources.failedReadAttempts, 15);
    assert.equal(legacy.rendererResources.detailedFailedReadAttempts, 4);
  } finally { await finishSession(session.id); }
});

test("site file paths preserve content versions and remain relative and portable for hostile URL components", () => {
  const rawUrl = "https://site.test/CON/a%3Ab/%2E%2E/..%5Coutside?token=secret";
  const artifact = { kind: "asset" as const, purpose: "response" as const,
    url: endpoint(rawUrl)!, rawUrl, hash: createHash("sha256").update("one").digest("hex"), mime: "application/json", bytes: 3 };
  const one = sitePath(artifact)!;
  const two = sitePath({ ...artifact, hash: createHash("sha256").update("two").digest("hex") })!;
  assert(one.startsWith("site/files/"));
  assert.notEqual(one, two);
  assert(!one.split("/").includes(".."));
  assert(!/[<>:"\\|?*]/.test(one));
  assert(one.includes("/_CON/"));
  assert(one.endsWith(".json"));
  assert(!one.includes("secret"));
  assert.equal(sitePath({ ...artifact, purpose: "storage" }), null);
});

test("site paths trim dots and spaces after shortening hostnames and directories", () => {
  for (const separator of [".", " "]) {
    const rawUrl = "https://" + "h".repeat(31) + ".example.test/" +
      encodeURIComponent("d".repeat(15) + separator + "tail") + "/file.js";
    const file = sitePath({ kind: "asset", purpose: "resource", rawUrl,
      url: endpoint(rawUrl)!, hash: "a".repeat(64), mime: "application/javascript", bytes: 1 });
    assert(file);
    for (const part of file.split("/"))
      assert(!/[. ]$/.test(part), "Nonportable component after shortening: " + JSON.stringify(part));
  }
});
