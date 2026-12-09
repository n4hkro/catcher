import { test } from "node:test";
import assert from "node:assert/strict";
import { StorageBuckets } from "../src/capture/storage-buckets";
import type { CaptureIO } from "../src/capture/network";

test("bucket change tracking retains partition identity and reads named CacheStorage without opening a bucket", async () => {
  const methods: Array<{ method: string; params?: object }> = [], artifacts: Array<{ label: string; value: any }> = [];
  const bucket = { storageKey: "https://bucket.test/", name: "offline" } as const;
  const info = { bucket, id: "bucket-id", expiration: 0, quota: 99, persistent: false, durability: "relaxed" } as const;
  const io = {
    allows: (url: string) => url.startsWith("https://bucket.test/"),
    async send<T>(method: string, params?: object) {
      methods.push({ method, params });
      if (method === "Storage.getStorageKeyForFrame") return { storageKey: bucket.storageKey } as T;
      return {} as T;
    },
    async save(_url: string, _mime: string, bytes: Uint8Array, _purpose: any, _id: string, label?: string) {
      artifacts.push({ label: label ?? "", value: JSON.parse(new TextDecoder().decode(bytes)) }); return "hash";
    },
    emit: async () => {}, loss: async () => {},
  } as unknown as CaptureIO;
  const resources = { async caches(origin: string, target: string, actual?: unknown) {
    assert.equal(origin, "https://bucket.test"); assert.equal(target, "child"); assert.deepEqual(actual, bucket);
  } } as any;
  const buckets = new StorageBuckets(io, resources);
  await buckets.snapshot("frame", "https://bucket.test/page", "child", () => true);
  await buckets.handle("Storage.storageBucketCreatedOrUpdated", { bucketInfo: info }, "child");
  const change = artifacts.find((item) => item.value.change === "created-or-updated");
  assert.deepEqual(change?.value.buckets, [info]);
  assert.equal(change?.value.storageKey, bucket.storageKey);
  assert.deepEqual(methods.map(({ method }) => method), ["Storage.getStorageKeyForFrame", "Storage.setStorageBucketTracking", "Runtime.evaluate"]);
  await buckets.stop();
  assert.deepEqual(methods.at(-1), { method: "Storage.setStorageBucketTracking", params: { storageKey: bucket.storageKey, enable: false } });
  assert.equal(methods.some(({ method }) => /Bucket\.open|deleteStorageBucket/.test(method)), false);
});
