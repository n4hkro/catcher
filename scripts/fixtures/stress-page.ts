import { VERSION } from "../../src/core/protocol";
import { assets, assetChunks, database, finishSession, sessions, saveAsset, startSession, writeBatch } from "../../src/storage/database";
import { exportTo } from "../../src/export/archive";
import { createSHA256 } from "hash-wasm";

const report = (value: unknown) => console.log("STRESS " + JSON.stringify(value));
const started = performance.now();
const existing = (await sessions()).find((s) => s.status === "completed" && s.assetCount === 10_000);
const s = existing ?? await startSession(42, "https://stress.invalid", false, true);
report({ stage: "opened", session: s.id, existing: !!existing, count: s.count });
let expectedBytes = 0;
const lags: number[] = [];
if (!existing) for (let i = 0; i < 10_000; i++) {
  const bytes = new Uint8Array(i < 1024 ? 1024 * 1024 : 67);
  let seed = i + 1;
  for (let j = 0; j < bytes.length; j++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; bytes[j] = seed & 255; }
  const at = performance.now();
  const hash = await saveAsset(s.id, s.origin + "/" + i, "application/octet-stream", bytes, 42, "debugger");
  if (!hash) throw Error("Asset rejected: " + i);
  expectedBytes += bytes.length; lags.push(performance.now() - at);
  if (i % 100 === 0) report({ assets: i, bytes: expectedBytes, elapsedMs: performance.now() - started });
}
const assetMs = performance.now() - started;
if (!existing) for (let n = 0; n < 1_000_000; n += 1000) {
  await writeBatch({ session: s.id, producer: "stress", sequence: n / 1000,
    items: Array.from({ length: 1000 }, (_, i) => ({ at: n + i,
      event: { kind: "diagnostic" as const, code: "stress-observation", outcome: "info" as const, count: 1 } })) },
  { source: "extension", tab: 42, frame: 0, document: "stress", page: null });
  if (n % 100_000 === 0) report({ events: n, elapsedMs: performance.now() - started });
}
const end = existing ?? await finishSession(s.id), ingestionMs = existing ? existing.ended! - existing.created : performance.now() - started;
lags.sort((a, b) => a - b);
report({ stage: "ingestion-complete", ingestionMs, assetIngestionMs: assetMs,
  p50WriteMs: lags[Math.floor(lags.length * .5)], p95WriteMs: lags[Math.floor(lags.length * .95)] });
if (existing) expectedBytes = existing.assetBytes;
if (end.assetCount !== 10_000 || end.count !== 1_010_000 || end.assetBytes !== expectedBytes) throw Error("Stress counters mismatch");
let verifiedBytes = 0, verifiedAssets = 0;
for await (const asset of assets(s.id)) {
  const hash = await createSHA256(); let length = 0;
  for await (const bytes of assetChunks(asset)) { hash.update(bytes); length += bytes.length; }
  if (hash.digest("hex") !== asset.hash || length !== asset.bytes) throw Error("Stress readback mismatch");
  verifiedBytes += length; verifiedAssets++;
  if (verifiedAssets % 1000 === 0) report({ stage: "readback", verifiedAssets, verifiedBytes });
}
const root = await navigator.storage.getDirectory(), handle = await root.getFileHandle("stress.zip", { create: true });
const exportStart = performance.now();
await exportTo(end, "zip", await handle.createWritable(), { profile: "compact", progress: (file, files) => {
  if (files < 8 || files % 1000 === 0) report({ stage: "export", file, files });
} });
const file = await handle.getFile();
const a = document.createElement("a"); a.download = "stress.zip"; a.href = URL.createObjectURL(file); a.textContent = "Download"; document.body.append(a);
lags.sort((a, b) => a - b);
const result = { version: VERSION, browser: navigator.userAgent, assets: verifiedAssets, events: end.count, uniquePayloadBytes: verifiedBytes,
  resumedExport: !!existing, assetIngestionMs: existing ? null : assetMs, ingestionMs, exportMs: performance.now() - exportStart, zipBytes: file.size,
  p50WriteMs: lags[Math.floor(lags.length * .5)], p95WriteMs: lags[Math.floor(lags.length * .95)],
  storage: await navigator.storage.estimate(), losses: end.losses };
report(result);
(globalThis as unknown as { stressResult: unknown }).stressResult = result;
(await database()).close();
