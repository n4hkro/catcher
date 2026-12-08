import type { Protocol } from "devtools-protocol";
import type { CaptureIO } from "./network";
import { decodeBody } from "./network";
import { fileSystemExpression, type collectFileSystem } from "./file-system";
import { generatedExpression, type collectGenerated } from "./generated";
import { sameFrameDocument, type BrowserFrame } from "./frames";
type FrameProof = { frame: BrowserFrame; url: string; current(): boolean };

/** Move bounded isolated-world binary results into the content-addressed store. */
export class FrameArtifacts {
  constructor(private io: CaptureIO) {}

  private async evaluate<T extends { url: string }>(expression: string, contextId: number, target: string, proof?: FrameProof) {
    const response = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
      expression, contextId, returnByValue: true, awaitPromise: true,
    }, target);
    if (response.exceptionDetails || !response.result.value) throw Error(response.exceptionDetails?.text || "Frame read unavailable");
    const value = response.result.value as T;
    if (proof ? !proof.current() || !sameFrameDocument(proof.frame, value.url) || !this.io.allows(proof.url)
      : !this.io.allows(value.url)) throw Error("Frame navigated outside session origins");
    return value;
  }

  async fileSystem(contextId: number, target: string, proof?: FrameProof) {
    const value = await this.evaluate<Awaited<ReturnType<typeof collectFileSystem>>>(fileSystemExpression, contextId, target, proof);
    const url = proof?.url ?? value.url;
    for (const file of value.entries) {
      if (file.base64 === undefined) continue;
      const bytes = decodeBody(file.base64, true);
      delete file.base64;
      if (proof && !proof.current()) throw Error("Frame document changed");
      file.body = bytes ? await this.io.save(url, file.mime || "application/octet-stream", bytes,
        "opfs-file", "", JSON.stringify({ path: file.path })) : null;
      if (!file.body) { file.state = "budget"; value.complete = false; }
    }
    if (!value.available) await this.io.emit({ kind: "diagnostic", code: "opfs-unavailable", count: 1, outcome: "not-supported" });
    else if (!value.complete) await this.io.loss("opfs-partial");
    await this.io.save(url, "application/json", new TextEncoder().encode(JSON.stringify(value)),
      "storage", "", "Origin private filesystem paths, metadata and content hashes");
  }

  async generated(contextId: number, target: string, proof?: FrameProof) {
    const value = await this.evaluate<Awaited<ReturnType<typeof collectGenerated>>>(generatedExpression, contextId, target, proof);
    const url = proof?.url ?? value.url;
    for (const file of value.files) {
      if (file.base64 === undefined) continue;
      const bytes = decodeBody(file.base64, true);
      delete file.base64;
      if (proof && !proof.current()) throw Error("Frame document changed");
      file.body = bytes ? await this.io.save(url, file.mime, bytes, file.kind, "", JSON.stringify({
        element: file.element, tag: file.tag, originalURL: file.originalURL,
      })) : null;
      if (!file.body) { file.state = "budget"; value.complete = false; }
    }
    if (!value.complete) await this.io.loss("generated-resources-partial");
    await this.io.save(url, "application/json", new TextEncoder().encode(JSON.stringify(value)),
      "dom", "", "Canvas pixels and local blob/data resources");
  }
}
