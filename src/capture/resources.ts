import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import { decodeBody, type CaptureIO } from "./network";
import { endpoint } from "../core/urls";
import { frameAccessUrl } from "./frames";
import { readCachedResource } from "./cached-resource";

/** Read representations already held by Chromium; no site requests are made. */
export class BrowserResources {
  constructor(private io: CaptureIO) {}

  async renderer(target = "") {
    const { frameTree } = await this.io.send<Protocol.Page.GetResourceTreeResponse>(
      "Page.getResourceTree", {}, target,
    );
    const jobs: Array<() => Promise<void>> = [];
    const seen = new Set<string>();
    const worlds = new Map<string, Promise<number>>();
    const cached = async (frame: Protocol.Page.Frame, url: string) => {
      if (!/^https?:/.test(frame.url) || new URL(frame.url).origin !== new URL(url).origin)
        throw Error("HTTP cache recovery unavailable for this frame origin");
      let world = worlds.get(frame.id);
      if (!world) {
        world = this.io.send<Protocol.Page.CreateIsolatedWorldResponse>("Page.createIsolatedWorld", {
          frameId: frame.id, worldName: "catcher-storage", grantUniveralAccess: false,
        }, target).then((result) => result.executionContextId);
        worlds.set(frame.id, world);
      }
      const result = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
        expression: `(${readCachedResource.toString()})(${JSON.stringify(url)},${JSON.stringify(frame.url)},${LIMITS.asset})\n//# sourceURL=catcher://cache/read`,
        contextId: await world, returnByValue: true, awaitPromise: true,
      }, target);
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      const body = result.result.value as Awaited<ReturnType<typeof readCachedResource>> | undefined;
      if (!body || typeof body.content !== "string" || body.base64Encoded !== true ||
        !this.io.allows(body.url) || body.url !== url) throw Error("Unverified HTTP cache representation");
      return body;
    };
    let omitted = 0;
    const walk = (tree: Protocol.Page.FrameResourceTree) => {
      if (frameAccessUrl(tree.frame, (url) => this.io.allows(url))) {
        // The document itself is not listed among its subresources.
        const resources: Protocol.Page.FrameResource[] = [
          { url: tree.frame.url, mimeType: tree.frame.mimeType, type: "Document", contentSize: undefined },
          ...tree.resources,
        ];
        for (const resource of resources) {
          if (!this.io.allows(resource.url) || resource.failed || resource.canceled) continue;
          const key = tree.frame.id + "\0" + resource.url;
          if (seen.has(key)) continue;
          seen.add(key);
          if (jobs.length >= LIMITS.resourceEntries) { omitted++; continue; }
          jobs.push(async () => {
            const diagnostic = (code: string, detail: string) => this.io.emit({
              kind: "diagnostic", code, count: 1, detail: detail.slice(0, 360),
              url: endpoint(resource.url), rawUrl: resource.url.slice(0, 8192),
              frameId: tree.frame.id.slice(0, 120), targetSession: (target || "root").slice(0, 120),
              resourceType: (resource.type || "Other").slice(0, 64),
            });
            if (resource.contentSize && resource.contentSize > LIMITS.asset) {
              await diagnostic("renderer-resource-size", "Resource contentSize exceeds " + LIMITS.asset + " bytes: " + resource.contentSize); return;
            }
            try {
              let body: Protocol.Page.GetResourceContentResponse;
              let source = "renderer-resource";
              let mime = resource.mimeType || "application/octet-stream";
              try {
                body = await this.io.send<Protocol.Page.GetResourceContentResponse>(
                  "Page.getResourceContent", { frameId: tree.frame.id, url: resource.url }, target,
                );
              } catch (rendererError) {
                try {
                  const recovered = await cached(tree.frame, resource.url);
                  body = recovered; mime = recovered.mime; source = "http-cache-fallback";
                } catch (cacheError) { throw Error(String(rendererError) + "; cache-only recovery: " + String(cacheError)); }
              }
              const bytes = decodeBody(body.content, body.base64Encoded, LIMITS.asset);
              if (!bytes) { await diagnostic("renderer-resource-size", "Decoded resource exceeds " + LIMITS.asset + " bytes"); return; }
              await this.io.save(resource.url, mime,
                bytes, "resource", "", JSON.stringify({
                  source, frameId: tree.frame.id, type: resource.type,
                  encoding: body.base64Encoded ? "binary" : "utf8",
                }));
            } catch (error) { await diagnostic("renderer-resource-unavailable", String(error)); }
          });
        }
      }
      for (const child of tree.childFrames ?? []) walk(child);
    };
    walk(frameTree);
    if (omitted) await this.io.loss("renderer-resource-limit", omitted);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
      while (next < jobs.length) await jobs[next++]!();
    }));
  }

  async caches(origin: string, target = "", storageBucket?: Protocol.Storage.StorageBucket) {
    if (!this.io.allows(origin)) return;
    const { caches } = await this.io.send<Protocol.CacheStorage.RequestCacheNamesResponse>(
      "CacheStorage.requestCacheNames", storageBucket ? { storageBucket } : { securityOrigin: origin }, target,
    );
    const cacheEntries: Array<{
      cache: Protocol.CacheStorage.Cache;
      count: number | null;
      complete: boolean;
      entries: Array<Record<string, unknown>>;
      error?: string;
    }> = [];
    let remaining: number = LIMITS.cacheEntries;
    if (caches.length > 100) await this.io.loss("cache-count-limit", caches.length - 100);
    for (const cache of caches.slice(0, 100)) {
      const output: (typeof cacheEntries)[number] = {
        cache, count: null, complete: false, entries: [],
      };
      cacheEntries.push(output);
      let skipCount = 0;
      try {
        do {
          if (!remaining) { await this.io.loss("cache-entry-limit"); break; }
          const page = await this.io.send<Protocol.CacheStorage.RequestEntriesResponse>(
            "CacheStorage.requestEntries", { cacheId: cache.cacheId, skipCount, pageSize: Math.min(100, remaining) }, target,
          );
          output.count = page.returnCount;
          for (const entry of page.cacheDataEntries) {
            if (!remaining) break;
            remaining--; skipCount++;
            if (!this.io.allows(entry.requestURL)) {
              output.entries.push({ requestURL: entry.requestURL, requestMethod: entry.requestMethod,
                responseStatus: entry.responseStatus, body: null, bodyState: "origin-excluded" });
              continue;
            }
            const item: Record<string, unknown> = { ...entry, body: null, bodyState: "unavailable", bodyEncoding: "binary" };
            output.entries.push(item);
            try {
              const length = entry.responseHeaders.find((h) => h.name.toLowerCase() === "content-length")?.value;
              if (length && Number(length) > LIMITS.asset) {
                item.bodyState = "oversize"; await this.io.loss("cache-body-size"); continue;
              }
              const { response } = await this.io.send<Protocol.CacheStorage.RequestCachedResponseResponse>(
                "CacheStorage.requestCachedResponse", { cacheId: cache.cacheId,
                  requestURL: entry.requestURL, requestHeaders: entry.requestHeaders }, target,
              );
              const bytes = decodeBody(response.body, true, LIMITS.asset);
              if (!bytes) { item.bodyState = "oversize"; await this.io.loss("cache-body-size"); continue; }
              const mime = entry.responseHeaders.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "application/octet-stream";
              const hash = await this.io.save(entry.requestURL, mime.split(";")[0]!.slice(0, 120),
                bytes, "cache-response", "", JSON.stringify({ source: "CacheStorage", cacheName: cache.cacheName, storageBucket, encoding: "binary" }));
              item.body = hash;
              item.bytes = bytes.length;
              item.bodyState = hash ? "captured" : "budget";
            } catch { await this.io.loss("cache-body-unavailable"); }
          }
          if (skipCount >= page.returnCount) { output.complete = true; break; }
          if (!page.cacheDataEntries.length) { await this.io.loss("cache-pagination-incomplete"); break; }
        } while (remaining > 0);
        if (!output.complete && !remaining) await this.io.loss("cache-entry-limit");
      } catch (error) {
        output.error = String(error).slice(0, 360);
        await this.io.loss("cache-entries-unavailable");
      }
    }
    await this.io.save(origin, "application/json", new TextEncoder().encode(JSON.stringify({
      format: "CATCHER_CACHE_STATE_V1", origin, storageBucket, cacheEntries, includesBodies: true,
      complete: caches.length <= 100 && cacheEntries.every((c) => c.complete && c.entries.every((e) => e.bodyState === "captured")),
    })), "storage", "", "CacheStorage entries and response bodies");
  }
}
