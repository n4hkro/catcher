import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import { decodeBody, type CaptureIO } from "./network";
import { endpoint } from "../core/urls";
import { frameAccessUrl } from "./frames";

/** Read representations already held by Chromium; no site requests are made. */
export class BrowserResources {
  constructor(private io: CaptureIO) {}

  async renderer(target = "") {
    const { frameTree } = await this.io.send<Protocol.Page.GetResourceTreeResponse>(
      "Page.getResourceTree", {}, target,
    );
    const jobs: Array<() => Promise<void>> = [];
    const seen = new Set<string>();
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
              const body = await this.io.send<Protocol.Page.GetResourceContentResponse>(
                "Page.getResourceContent", { frameId: tree.frame.id, url: resource.url }, target,
              );
              const bytes = decodeBody(body.content, body.base64Encoded, LIMITS.asset);
              if (!bytes) { await diagnostic("renderer-resource-size", "Decoded resource exceeds " + LIMITS.asset + " bytes"); return; }
              await this.io.save(resource.url, resource.mimeType || "application/octet-stream",
                bytes, "resource", "", JSON.stringify({
                  source: "renderer-resource", frameId: tree.frame.id, type: resource.type,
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

  async caches(origin: string, target = "") {
    if (!this.io.allows(origin)) return;
    const { caches } = await this.io.send<Protocol.CacheStorage.RequestCacheNamesResponse>(
      "CacheStorage.requestCacheNames", { securityOrigin: origin }, target,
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
                bytes, "cache-response", "", JSON.stringify({ source: "CacheStorage", cacheName: cache.cacheName, encoding: "binary" }));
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
      format: "CATCHER_CACHE_STATE_V1", origin, cacheEntries, includesBodies: true,
      complete: caches.length <= 100 && cacheEntries.every((c) => c.complete && c.entries.every((e) => e.bodyState === "captured")),
    })), "storage", "", "CacheStorage entries and response bodies");
  }
}
