import { LIMITS } from "../core/protocol";

export interface GeneratedLimits { bytes: number; fileBytes: number; nodes: number; files: number; milliseconds: number }
export interface GeneratedFile {
  kind: "canvas" | "embedded-resource";
  element: number;
  tag: string;
  originalURL?: string;
  mime: string;
  base64?: string;
  body?: string | null;
  state: string;
  width?: number;
  height?: number;
}

/** Self-contained DOM reads. Fetch is restricted to local blob/data URLs. */
export async function collectGenerated(limits: GeneratedLimits) {
  const result = { format: "CATCHER_GENERATED_STATE_V1", url: location.href,
    files: [] as GeneratedFile[], bytes: 0, complete: true, errors: [] as string[], limits };
  const deadline = Date.now() + limits.milliseconds;
  const seen = new Set<string>();
  let nodes = 0;
  function save(file: GeneratedFile, data: string) {
    if (data.length > Math.ceil(limits.fileBytes / 3) * 4 || result.bytes + data.length > limits.bytes) {
      file.state = "budget"; result.complete = false; return;
    }
    file.base64 = data; file.state = "captured"; result.bytes += data.length;
  }
  async function embedded(element: Element, index: number, raw: string) {
    if (!/^(?:blob:|data:)/i.test(raw) || seen.has(raw)) return;
    seen.add(raw);
    if (raw.startsWith("blob:") && new URL(raw).origin !== location.origin) return;
    const file: GeneratedFile = { kind: "embedded-resource", element: index, tag: element.localName,
      ...(raw.startsWith("blob:") ? { originalURL: raw } : {}), mime: "application/octet-stream", state: "unavailable" };
    result.files.push(file);
    try {
      const response = await fetch(raw, { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      if (!response.ok || !response.body) throw Error("Embedded resource unavailable");
      file.mime = response.headers.get("content-type")?.split(";")[0] || file.mime;
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          length += item.value.length;
          if (length > limits.fileBytes || result.bytes + Math.ceil(length / 3) * 4 > limits.bytes) {
            file.state = "budget"; result.complete = false; return;
          }
          chunks.push(item.value);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      let binary = "";
      for (const chunk of chunks)
        for (let i = 0; i < chunk.length; i += 8192)
          binary += String.fromCharCode(...chunk.subarray(i, i + 8192));
      save(file, btoa(binary));
    } catch (error) { result.complete = false; result.errors.push(String(error).slice(0, 240)); }
  }
  async function walk(root: ParentNode) {
    // A TreeWalker avoids allocating a querySelectorAll list for an enormous DOM.
    const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_ELEMENT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (++nodes > limits.nodes || Date.now() >= deadline || result.files.length >= limits.files) {
        result.complete = false; break;
      }
      const el = node as Element;
      if (el instanceof HTMLCanvasElement) {
        const file: GeneratedFile = { kind: "canvas", element: nodes, tag: "canvas", mime: "image/png",
          state: "unavailable", width: el.width, height: el.height };
        result.files.push(file);
        try {
          if (!el.width || !el.height || el.width * el.height > 8_000_000) { file.state = "dimensions"; result.complete = false; }
          else {
            const data = el.toDataURL("image/png");
            if (!data.startsWith("data:image/png;base64,")) throw Error("Canvas pixels unavailable");
            save(file, data.slice(data.indexOf(",") + 1));
          }
        } catch (error) { result.complete = false; result.errors.push(String(error).slice(0, 240)); }
      }
      for (const raw of [el.getAttribute("src"), el.getAttribute("href"), el.getAttribute("poster"),
        el instanceof HTMLImageElement || el instanceof HTMLMediaElement ? el.currentSrc : null]) {
        if (!raw) continue;
        if (result.files.length >= limits.files || Date.now() >= deadline) { result.complete = false; break; }
        await embedded(el, nodes, raw);
      }
      if (el.shadowRoot) await walk(el.shadowRoot);
      if (nodes > limits.nodes || Date.now() >= deadline || result.files.length >= limits.files) break;
    }
  }
  await walk(document);
  return result;
}

export const generatedLimits: GeneratedLimits = {
  bytes: LIMITS.generatedBytes, fileBytes: LIMITS.storageValue, nodes: LIMITS.nodes,
  files: 128, milliseconds: 6000,
};
export const generatedExpression = `(${collectGenerated.toString()})(${JSON.stringify(generatedLimits)})`;
