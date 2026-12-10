import type { Protocol } from "devtools-protocol";
import type { CaptureIO } from "./network";
import type { BrowserResources } from "./resources";

type Tracking = { frame: string; url: string; target: string; storageKey: string; current(): boolean;
  buckets: Map<string, Protocol.Storage.StorageBucketInfo> };
/** CDP reports bucket changes, but has no command that lists buckets that
 * existed before tracking began. Preserve this gap instead of inventing an
 * enumeration or opening/creating a site bucket. */
export class StorageBuckets {
  private tracking = new Map<string, Tracking>();
  private starts = new Map<string, Promise<void>>();
  constructor(private io: CaptureIO, private resources: BrowserResources) {}
  private key(target: string, storageKey: string) { return target + "\0" + storageKey; }
  async handle(method: string, raw: unknown, target: string) {
    if (method === "Storage.storageBucketDeleted") {
      const { bucketId } = raw as Protocol.Storage.StorageBucketDeletedEvent;
      for (const value of this.tracking.values()) if (value.target === target && value.buckets.delete(bucketId) &&
        value.current() && this.io.allows(value.url)) await this.save(value, [], "deleted", bucketId);
      return;
    }
    const info = (raw as Protocol.Storage.StorageBucketCreatedOrUpdatedEvent).bucketInfo;
    const value = this.tracking.get(this.key(target, info.bucket.storageKey));
    if (!value || !value.current() || !this.io.allows(value.url) || value.buckets.size >= 128 && !value.buckets.has(info.id)) return;
    if (JSON.stringify(value.buckets.get(info.id)) === JSON.stringify(info)) return;
    value.buckets.set(info.id, info);
    await this.save(value, [info], "created-or-updated");
    if (info.bucket.name !== undefined && value.current() && this.io.allows(value.url))
      await this.resources.caches(new URL(value.url).origin, target, info.bucket);
  }
  private async save(value: Tracking, buckets: Protocol.Storage.StorageBucketInfo[], change: string, bucketId?: string) {
    await this.io.save(value.url, "application/json", new TextEncoder().encode(JSON.stringify({
      format: "CATCHER_STORAGE_BUCKETS_V1", url: value.url, frame: value.frame,
      targetSession: value.target || "root", storageKey: value.storageKey, at: Date.now(), change,
      ...(bucketId ? { bucketId } : {}), buckets, complete: false,
      inventory: "not-supported: CDP reports changes only; pre-existing buckets are not enumerated",
      indexedDB: "not-supported-by-extension-debugger", opfs: "not-supported-by-extension-debugger",
    })), "storage", "", "Storage Bucket lifecycle metadata; inventory is not supported");
  }
  async snapshot(frame: string, url: string, target: string, current: () => boolean) {
    if (!current() || !this.io.allows(url)) return;
    const started = this.starts.get(target + "\0" + frame);
    if (started) return started;
    const operation = this.start(frame, url, target, current);
    this.starts.set(target + "\0" + frame, operation);
    try { await operation; } finally { this.starts.delete(target + "\0" + frame); }
  }
  private async start(frame: string, url: string, target: string, current: () => boolean) {
    const { storageKey } = await this.io.send<Protocol.Storage.GetStorageKeyForFrameResponse>(
      "Storage.getStorageKeyForFrame", { frameId: frame }, target);
    if (!current() || !this.io.allows(url)) return;
    const key = this.key(target, storageKey);
    const previous = this.tracking.get(key);
    const value: Tracking = { frame, url, target, storageKey, current, buckets: previous?.buckets ?? new Map() };
    this.tracking.set(key, value);
    if (previous) return; // Refresh document ownership without retriggering all bucket events.
    await this.io.send("Storage.setStorageBucketTracking", { storageKey, enable: true }, target);
    // Wait for queued storage events on this flattened CDP session before
    // reporting that only future changes (not an inventory) are observable.
    await this.io.send("Runtime.evaluate", { expression: "0\n//# sourceURL=catcher://storage-buckets", returnByValue: true }, target);
    if (current() && this.io.allows(url)) await this.save(value, [], "tracking-started");
  }
  async stop() {
    const active = [...this.tracking.values()];
    this.tracking.clear(); this.starts.clear();
    await Promise.allSettled(active.map((value) => this.io.send("Storage.setStorageBucketTracking",
      { storageKey: value.storageKey, enable: false }, value.target)));
  }
  async detach(target: string) {
    const active = [...this.tracking.values()].filter((value) => value.target === target);
    for (const [key, value] of this.tracking) if (value.target === target) this.tracking.delete(key);
    for (const key of this.starts.keys()) if (key.startsWith(target + "\0")) this.starts.delete(key);
    await Promise.allSettled(active.map((value) => this.io.send("Storage.setStorageBucketTracking",
      { storageKey: value.storageKey, enable: false }, target)));
  }
}
