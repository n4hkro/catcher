import { LIMITS } from "../core/protocol";
import { decodeBody, type CaptureIO } from "./network";
import { endpoint } from "../core/urls";

/** Retrieve only explicitly declared maps. No guessed URLs or sourceRoot crawling. */
export class DeclaredSourceMaps {
  private attempted = new Set<string>();
  constructor(private io: CaptureIO, private load: typeof fetch = globalThis.fetch.bind(globalThis)) {}

  async capture(declaration: string, owner: string) {
    if (!declaration || !this.io.allows(owner)) return;
    let url: URL;
    try { url = new URL(declaration, owner); } catch { await this.io.loss("source-map-invalid-url"); return; }
    const inline = url.protocol === "data:";
    if (!inline && (!["https:", "http:"].includes(url.protocol) || !this.io.allows(url.href))) {
      await this.io.loss("source-map-origin-excluded"); return;
    }
    const key = inline ? owner + "\0" + declaration : url.href;
    if (this.attempted.has(key)) return;
    if (this.attempted.size >= LIMITS.sourceMaps) { await this.io.loss("source-map-limit"); return; }
    this.attempted.add(key);
    try {
      let bytes: Uint8Array<ArrayBuffer>;
      if (inline) {
        if (declaration.length > Math.ceil(LIMITS.asset * 4 / 3) + 512) throw Error("Source map too large");
        const comma = declaration.indexOf(",");
        if (comma < 0) throw Error("Invalid inline source map");
        const binary = /;base64$/i.test(declaration.slice(0, comma));
        const data = decodeURIComponent(declaration.slice(comma + 1));
        const decoded = decodeBody(data, binary);
        if (!decoded) throw Error("Source map too large");
        bytes = decoded;
      } else {
        // Redirects must be explicitly declared and allowed themselves. Fetching
        // here cannot silently read another origin through an allowed URL.
        const response = await this.load(url.href, {
          credentials: "include", redirect: "error", signal: AbortSignal.timeout(8000),
        });
        if (!response.ok || !response.body) throw Error("Source map HTTP " + response.status);
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (;;) {
            const item = await reader.read();
            if (item.done) break;
            size += item.value.length;
            if (size > LIMITS.asset) throw Error("Source map too large");
            chunks.push(item.value);
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      }
      const map = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
      if (map?.version !== 3 || (!Array.isArray(map.sources) && !Array.isArray(map.sections)))
        throw Error("Not a version 3 source map");
      await this.io.save(inline ? owner : url.href, "application/json", bytes, "source-map", "",
        JSON.stringify({ source: inline ? "inline-source-map" : "declared-source-map", owner }));
    } catch (error) {
      await this.io.emit({ kind: "diagnostic", code: "source-map-unavailable", count: 1,
        url: endpoint(inline ? owner : url.href), rawUrl: (inline ? owner : url.href).slice(0, 8192),
        detail: String(error).slice(0, 360) });
    }
  }
}
