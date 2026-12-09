/** Round-robin admission across tabs; bounded pending work is distinct from stored session size. */
export class FairScheduler {
  private queues = new Map<number, Array<{ run(): Promise<unknown>; resolve(value: unknown): void; reject(error: unknown): void }>>();
  private active = 0;
  private waiting = 0;
  constructor(readonly concurrency = 4, readonly capacity = 2048) {}
  get state() { return { active: this.active, waiting: this.waiting, concurrency: this.concurrency, capacity: this.capacity }; }
  run<T>(tab: number, run: () => Promise<T>): Promise<T> {
    if (this.waiting >= this.capacity) return Promise.reject(Error("Global capture queue full"));
    return new Promise<T>((resolve, reject) => {
      const queue = this.queues.get(tab) ?? [];
      queue.push({ run, resolve: resolve as (value: unknown) => void, reject });
      this.queues.set(tab, queue); this.waiting++;
      this.drain();
    });
  }
  private drain() {
    while (this.active < this.concurrency && this.waiting) {
      const [tab, queue] = this.queues.entries().next().value!;
      this.queues.delete(tab);
      const job = queue.shift()!;
      if (queue.length) this.queues.set(tab, queue);
      this.waiting--; this.active++;
      void Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => { this.active--; this.drain(); });
    }
  }
}
export const captureScheduler = new FairScheduler();
// Distinct from CDP work: a capture task may await a write without deadlocking
// its own scheduler. This bounds native IDB transactions across every tab.
export const captureWrites = new FairScheduler(4, 2048);
const buffers = new Map<object, Set<string>>();
let allocatedBuffers = 0;
export function reserveCdpBuffer(owner: object, target: string, bytes: number, total: number) {
  const owned = buffers.get(owner) ?? new Set<string>();
  if (owned.has(target)) return true;
  if (allocatedBuffers + bytes > total) return false;
  owned.add(target); buffers.set(owner, owned); allocatedBuffers += bytes; return true;
}
export function releaseCdpBuffers(owner: object, bytes: number, target?: string) {
  const owned = buffers.get(owner); if (!owned) return;
  if (target !== undefined) { if (owned.delete(target)) allocatedBuffers -= bytes; }
  else { allocatedBuffers -= owned.size * bytes; buffers.delete(owner); }
}
