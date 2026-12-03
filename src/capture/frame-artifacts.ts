import type { Protocol } from "devtools-protocol";
import type { CaptureIO } from "./network";
import { decodeBody } from "./network";
import { fileSystemExpression, type collectFileSystem } from "./file-system";
import { generatedExpression, type collectGenerated } from "./generated";

/** Move bounded isolated-world binary results into the content-addressed store. */
export class FrameArtifacts {
  constructor(private io: CaptureIO) {}

  private async evaluate<T extends { url: string }>(expression: string, contextId: number, target: string) {
    const response = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
      expression, contextId, returnByValue: true, awaitPromise: true,
    }, target);
    if (response.exceptionDetails || !response.result.value) throw Error(response.exceptionDetails?.text || "Frame read unavailable");
    const value = response.result.value as T;
    if (!this.io.allows(value.url)) throw Error("Frame navigated outside session origins");
    return value;
  }

  async fileSystem(contextId: number, target: string) {
    const value = await this.evaluate<Awaited<ReturnType<typeof collectFileSystem>>>(fileSystemExpression, contextId, target);
    for (const file of value.entries) {
      if (file.base64 === undefined) continue;
      const bytes = decodeBody(file.base64, true);
      delete file.base64;
      file.body = bytes ? await this.io.save(value.url, file.mime || "application/octet-stream", bytes,
        "opfs-file", "", JSON.stringify({ path: file.path })) : null;
      if (!file.body) { file.state = "budget"; value.complete = false; }
    }
    if (!value.available) await this.io.loss("opfs-unavailable");
    else if (!value.complete) await this.io.loss("opfs-partial");
    await this.io.save(value.url, "application/json", new TextEncoder().encode(JSON.stringify(value)),
      "storage", "", "Origin private filesystem paths, metadata and content hashes");
  }

  async generated(contextId: number, target: string) {
    const value = await this.evaluate<Awaited<ReturnType<typeof collectGenerated>>>(generatedExpression, contextId, target);
    for (const file of value.files) {
      if (file.base64 === undefined) continue;
      const bytes = decodeBody(file.base64, true);
      delete file.base64;
      file.body = bytes ? await this.io.save(value.url, file.mime, bytes, file.kind, "", JSON.stringify({
        element: file.element, tag: file.tag, originalURL: file.originalURL,
      })) : null;
      if (!file.body) { file.state = "budget"; value.complete = false; }
    }
    if (!value.complete) await this.io.loss("generated-resources-partial");
    await this.io.save(value.url, "application/json", new TextEncoder().encode(JSON.stringify(value)),
      "dom", "", "Canvas pixels and local blob/data resources");
  }
}
