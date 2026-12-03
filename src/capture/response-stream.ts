import { LIMITS } from "../core/protocol";
import type { CaptureIO } from "./network";

export interface ResponseBuffer {
  ready: Promise<void>;
  chunks: Uint8Array<ArrayBuffer>[];
  bytes: number;
  enabled: boolean;
  truncated: boolean;
  released: boolean;
}

/** Observe response bytes without intercepting, consuming or cancelling the site's stream. */
export class ResponseStreams {
  private bytes = 0;
  private active = 0;
  constructor(private io: CaptureIO) {}

  begin(requestId: string, target: string): ResponseBuffer | undefined {
    if (this.active >= LIMITS.responseStreams) return;
    this.active++;
    const buffer: ResponseBuffer = {
      ready: Promise.resolve(), chunks: [], bytes: 0,
      enabled: false, truncated: false, released: false,
    };
    buffer.ready = this.io.send<{ bufferedData: string }>(
      "Network.streamResourceContent", { requestId }, target,
    ).then((result) => {
      if (typeof result.bufferedData !== "string") throw Error("Streaming unsupported");
      buffer.enabled = true;
      // dataReceived may race the command reply. Browser-buffered data is first.
      this.append(buffer, result.bufferedData, true);
    }).catch(() => {
      // Completed responses still use getResponseBody on older browsers.
      buffer.enabled = false;
    });
    return buffer;
  }

  append(buffer: ResponseBuffer, data: string, first = false) {
    if (buffer.released || (!first && buffer.truncated) || !data) return;
    const capacity = Math.max(0, Math.min(LIMITS.asset,
      LIMITS.responseStreamBytes - this.bytes + buffer.bytes));
    const room = first ? capacity : capacity - buffer.bytes;
    try {
      // Decode a bounded prefix; never allocate an unbounded base64 payload.
      const length = Math.max(0, Math.ceil(room / 3) * 4);
      const binary = atob(data.length <= length + 4 ? data : data.slice(0, length));
      let chunk = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const originalSize = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
      if (chunk.length > room) chunk = chunk.slice(0, room);
      if (first) {
        this.bytes -= buffer.bytes;
        const previous = buffer.chunks;
        buffer.chunks = chunk.length ? [chunk] : [];
        buffer.bytes = chunk.length;
        for (const part of previous) {
          const keep = Math.max(0, Math.min(part.length, capacity - buffer.bytes));
          if (keep) buffer.chunks.push(keep === part.length ? part : part.slice(0, keep));
          buffer.bytes += keep;
          if (keep < part.length) this.truncate(buffer, "cdp-response-stream-size");
        }
        this.bytes += buffer.bytes;
      } else if (buffer.chunks.length < LIMITS.responseStreamChunks) {
        if (chunk.length) buffer.chunks.push(chunk);
        buffer.bytes += chunk.length;
        this.bytes += chunk.length;
      } else {
        this.truncate(buffer, "cdp-response-stream-chunk-limit");
      }
      if (chunk.length < originalSize) this.truncate(buffer, "cdp-response-stream-size");
    } catch {
      this.truncate(buffer, "cdp-response-stream-invalid-data");
    }
  }

  private truncate(buffer: ResponseBuffer, code: string) {
    if (!buffer.truncated) this.io.loss(code).catch(() => {});
    buffer.truncated = true;
  }

  async read(buffer: ResponseBuffer) {
    await buffer.ready;
    if (!buffer.enabled) return null;
    const bytes = new Uint8Array(buffer.bytes);
    let offset = 0;
    for (const chunk of buffer.chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  }

  release(buffer: ResponseBuffer) {
    if (buffer.released) return;
    buffer.released = true;
    this.bytes -= buffer.bytes;
    this.active--;
    buffer.chunks = [];
    buffer.bytes = 0;
  }
}
