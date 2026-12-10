import { LIMITS } from "../core/protocol";
import type { CaptureIO } from "./network";

export interface ResponseBuffer {
  ready: Promise<void>;
  chunks: Uint8Array<ArrayBuffer>[];
  bytes: number;
  enabled: boolean;
  truncated: boolean;
  released: boolean;
  writer?: Awaited<ReturnType<NonNullable<CaptureIO["openBody"]>>>;
  writes: Promise<void>;
  spooled: boolean;
  finalized: boolean;
  pending: Uint8Array<ArrayBuffer>[];
  pendingBytes: number;
  timer?: ReturnType<typeof setTimeout>;
}
// Across every tab/target in this worker. Browser producers cannot be paused.
let queuedBytes = 0;
let bufferedBytes = 0;

/** Observe response bytes without intercepting, consuming or cancelling the site's stream. */
export class ResponseStreams {
  private active = 0;
  constructor(private io: CaptureIO) {}

  begin(requestId: string, target: string, observation?: { url: string; mime: string; id: string }): ResponseBuffer | undefined {
    if (this.active >= LIMITS.responseStreams) return;
    this.active++;
    const buffer: ResponseBuffer = {
      ready: Promise.resolve(), chunks: [], bytes: 0,
      enabled: false, truncated: false, released: false,
      writes: Promise.resolve(), spooled: false, finalized: false,
      pending: [], pendingBytes: 0,
    };
    buffer.ready = this.io.send<{ bufferedData: string }>(
      "Network.streamResourceContent", { requestId }, target,
    ).then(async (result) => {
      if (buffer.released) return;
      if (typeof result.bufferedData !== "string") throw Error("Streaming unsupported");
      buffer.enabled = true;
      if (this.io.openBody && observation) {
        buffer.writer = await this.io.openBody(observation.url, observation.mime, observation.id);
        if (buffer.released) { await buffer.writer?.finish(false); return; }
        if (buffer.writer) {
          const pending = buffer.chunks;
          bufferedBytes -= buffer.bytes;
          buffer.chunks = []; buffer.bytes = 0; buffer.spooled = true;
          this.append(buffer, result.bufferedData, true);
          for (const chunk of pending) this.persist(buffer, chunk);
          return;
        }
      }
      // dataReceived may race the command reply. Browser-buffered data is first.
      this.append(buffer, result.bufferedData, true);
    }).catch((error) => {
      // Completed responses still use getResponseBody on older browsers.
      buffer.enabled = false;
      const unsupported = /wasn't found|was not found|not supported|Unknown method|Method not found|Streaming unsupported/i.test(String(error));
      void this.io.emit({ kind: "diagnostic", code: unsupported ? "cdp-stream-capability-unavailable" : "cdp-stream-start-unavailable",
        outcome: unsupported ? "not-supported" : "info", count: 1,
        detail: String(error).slice(0, 360) }).catch(() => {});
    });
    return buffer;
  }

  append(buffer: ResponseBuffer, data: string, first = false) {
    if (buffer.released || (!first && buffer.truncated) || !data) return;
    if (buffer.spooled) {
      try {
        // Multiples of 4 retain base64 alignment; no session-sized allocation.
        const step = Math.floor(LIMITS.storageChunk / 3) * 4;
        for (let offset = 0; offset < data.length; offset += step) {
          if (queuedBytes + LIMITS.storageChunk > LIMITS.responseStreamBytes) {
            this.truncate(buffer, "cdp-response-disk-backpressure"); break;
          }
          const binary = atob(data.slice(offset, offset + step));
          this.persist(buffer, Uint8Array.from(binary, (c) => c.charCodeAt(0)));
        }
      } catch { this.truncate(buffer, "cdp-response-stream-invalid-data"); }
      return;
    }
    const capacity = Math.max(0, Math.min(LIMITS.asset,
      LIMITS.responseStreamBytes - bufferedBytes + buffer.bytes));
    const room = first ? capacity : capacity - buffer.bytes;
    try {
      // Decode a bounded prefix; never allocate an unbounded base64 payload.
      const length = Math.max(0, Math.ceil(room / 3) * 4);
      const binary = atob(data.length <= length + 4 ? data : data.slice(0, length));
      let chunk = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const originalSize = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
      if (chunk.length > room) chunk = chunk.slice(0, room);
      if (first) {
        bufferedBytes -= buffer.bytes;
        const previous = buffer.chunks;
        buffer.chunks = chunk.length ? [chunk] : [];
        buffer.bytes = chunk.length;
        for (const part of previous) {
          const keep = Math.max(0, Math.min(part.length, capacity - buffer.bytes));
          if (keep) buffer.chunks.push(keep === part.length ? part : part.slice(0, keep));
          buffer.bytes += keep;
          if (keep < part.length) this.truncate(buffer, "cdp-response-stream-size");
        }
        bufferedBytes += buffer.bytes;
      } else if (buffer.chunks.length < LIMITS.responseStreamChunks) {
        if (chunk.length) buffer.chunks.push(chunk);
        buffer.bytes += chunk.length;
        bufferedBytes += chunk.length;
      } else {
        this.truncate(buffer, "cdp-response-stream-chunk-limit");
      }
      if (chunk.length < originalSize) this.truncate(buffer, "cdp-response-stream-size");
    } catch {
      this.truncate(buffer, "cdp-response-stream-invalid-data");
    }
  }

  private persist(buffer: ResponseBuffer, bytes: Uint8Array<ArrayBuffer>) {
    if (queuedBytes + bytes.length > LIMITS.responseStreamBytes) {
      this.truncate(buffer, "cdp-response-disk-backpressure"); return;
    }
    queuedBytes += bytes.length;
    buffer.pending.push(bytes); buffer.pendingBytes += bytes.length;
    if (buffer.pendingBytes >= LIMITS.storageChunk) this.flush(buffer);
    else buffer.timer ??= setTimeout(() => this.flush(buffer), 100);
  }
  private flush(buffer: ResponseBuffer) {
    clearTimeout(buffer.timer); buffer.timer = undefined;
    if (!buffer.pendingBytes) return;
    const bytes = new Uint8Array(buffer.pendingBytes);
    let offset = 0;
    for (const chunk of buffer.pending) { bytes.set(chunk, offset); offset += chunk.length; }
    buffer.pending = []; buffer.pendingBytes = 0;
    buffer.writes = buffer.writes.then(() => buffer.writer!.append(bytes))
      .catch(() => { this.truncate(buffer, "cdp-response-disk-write-failed"); })
      .finally(() => { queuedBytes -= bytes.length; });
  }

  async finish(buffer: ResponseBuffer, complete: boolean) {
    await buffer.ready;
    if (!buffer.spooled || !buffer.writer || buffer.finalized) return null;
    buffer.finalized = true;
    this.flush(buffer);
    await buffer.writes;
    const hash = await buffer.writer.finish(complete && !buffer.truncated);
    return { hash, bytes: buffer.writer.bytes, complete: complete && !buffer.truncated };
  }

  private truncate(buffer: ResponseBuffer, code: string) {
    if (!buffer.truncated) this.io.loss(code).catch(() => {});
    buffer.truncated = true;
  }

  async read(buffer: ResponseBuffer) {
    await buffer.ready;
    if (buffer.spooled) return null;
    if (!buffer.enabled) return null;
    const bytes = new Uint8Array(buffer.bytes);
    let offset = 0;
    for (const chunk of buffer.chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  }

  release(buffer: ResponseBuffer) {
    if (buffer.released) return;
    buffer.released = true;
    if (buffer.spooled && !buffer.finalized) void this.finish(buffer, false).catch(() => {});
    bufferedBytes -= buffer.bytes;
    this.active--;
    buffer.chunks = [];
    buffer.bytes = 0;
  }
}
