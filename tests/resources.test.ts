import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BrowserResources } from "../src/capture/resources";
import type { CaptureIO } from "../src/capture/network";
import { sitePath } from "../src/export/site";
import { endpoint } from "../src/core/urls";

test("renderer recovery excludes disallowed frames and resources and performs only browser reads", async () => {
  const origin = "https://resource.test";
  const calls: Array<{ method: string; params: object | undefined; target: string | undefined }> = [];
  const files: Uint8Array[] = [];
  const io: CaptureIO = {
    allows: (url) => { try { return new URL(url).origin === origin; } catch { return false; } },
    send: async <T>(method: string, params?: object, target?: string) => {
      calls.push({ method, params, target });
      if (method === "Page.getResourceTree") return { frameTree: {
        frame: { id: "main", url: origin + "/", mimeType: "text/html" },
        resources: [{ url: origin + "/a.bin", mimeType: "application/octet-stream" },
          { url: "https://excluded.test/asset", mimeType: "text/plain" }],
        childFrames: [{ frame: { id: "excluded", url: "https://excluded.test/", mimeType: "text/html" },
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
