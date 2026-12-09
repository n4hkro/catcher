import type { Evidence, Sample } from "../core/protocol";

// Shared across capture instances in the MV3 worker. Session size is unrelated
// to this admission budget; acknowledged events have already committed to IDB.
let pendingBytes = 0;
const maxPendingBytes = 16 * 1024 * 1024;
type Entry = { sample: Sample; document: string; bytes: number; resolve(): void; reject(error: unknown): void };

/** Coalesce bursts into atomic writes while retaining event time and document. */
export class EventJournal {
  private queue: Entry[] = [];
  private running = false;
  constructor(private write: (items: Sample[], document: string) => Promise<unknown>) {}
  emit(event: Evidence, document: string, at: number): Promise<void> {
    const bytes = JSON.stringify(event).length * 2 + document.length * 2 + 128;
    if (pendingBytes + bytes > maxPendingBytes || this.queue.length >= 2048)
      return Promise.reject(new DOMException("Capture event queue full", "QuotaExceededError"));
    pendingBytes += bytes;
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ sample: { event, at }, document, bytes, resolve, reject });
      if (!this.running) { this.running = true; queueMicrotask(() => { void this.drain(); }); }
    });
  }
  private async drain() {
    try {
      while (this.queue.length) {
        const document = this.queue[0]!.document;
        let count = 1;
        while (count < Math.min(64, this.queue.length) && this.queue[count]!.document === document) count++;
        const batch = this.queue.splice(0, count);
        try { await this.write(batch.map((e) => e.sample), document); for (const e of batch) e.resolve(); }
        catch (error) { for (const e of batch) e.reject(error); }
        finally { for (const e of batch) pendingBytes -= e.bytes; }
      }
    } finally { this.running = false; }
  }
}
