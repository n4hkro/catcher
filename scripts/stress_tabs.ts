import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { createHash } from "node:crypto";
import { VERSION, type Asset, type Session, type StoredSample, type HttpExchange } from "../src/core/protocol";
import { installAssetReader } from "../tests/browser/asset-reader";
import { browserProcesses } from "./process_metrics";

const count = Number(process.env.CATCHER_STRESS_TABS ?? 20), duration = Number(process.env.CATCHER_SOAK_SECONDS ?? 120);
assert(count >= 20 && count <= 50 && duration >= 30);
const payload = Buffer.alloc(12 * 1024 * 1024);
for (let i = 0; i < payload.length; i++) payload[i] = (i * 13 + (i >> 12)) % 251;
const expected = createHash("sha256").update(payload).digest("hex");
const server = createServer((req, res) => {
  if (req.url === "/large") {
    res.setHeader("Content-Type", "application/octet-stream");
    let at = 0;
    const timer = setInterval(() => { res.write(payload.subarray(at, at += 32 * 1024)); if (at >= payload.length) { clearInterval(timer); res.end(); } }, 3);
    res.on("close", () => clearInterval(timer)); return;
  }
  if (req.url === "/endless") {
    res.setHeader("Content-Type", "text/plain"); res.write("begin\n");
    let i = 0; const timer = setInterval(() => res.write("line-" + i++ + "\n"), 40);
    res.on("close", () => clearInterval(timer)); return;
  }
  if (req.url?.startsWith("/api")) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ observed: req.url })); return; }
  res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><title>Soak</title><p>Twenty tab fixture</p>');
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address(); assert(address && typeof address === "object");
const origin = "http://127.0.0.1:" + address.port;
await mkdir(".local", { recursive: true });
const dir = await mkdtemp(path.resolve(".local/soak-")), ext = path.join(dir, "extension");
await cp(".output/chrome-mv3", ext, { recursive: true });
const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
await writeFile(mf, JSON.stringify({ ...manifest, host_permissions: ["http://*/*", "https://*/*"] }));
const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), { headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(), args: ["--headless=new", "--remote-debugging-port=0", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"] });
try {
  await ctx.addInitScript(installAssetReader);
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker"), base = new URL(sw.url());
  await sw.evaluate(() => {
    const pending = new Map<number, object>(); let sequence = 0;
    const metrics = { completedWrites: 0, failedWrites: 0, maxPending: 0, writeLagMs: [] as number[] };
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args: Parameters<IDBDatabase["transaction"]>) {
      const tx = original.apply(this, args), id = ++sequence;
      const started = performance.now();
      pending.set(id, { at: Date.now(), stores: args[0], mode: args[1] });
      metrics.maxPending = Math.max(metrics.maxPending, pending.size);
      for (const event of ["complete", "abort"]) tx.addEventListener(event, () => {
        pending.delete(id);
        if (args[1] !== "readwrite") return;
        if (event === "abort") { metrics.failedWrites++; return; }
        metrics.completedWrites++;
        const lag = performance.now() - started, index = metrics.completedWrites - 1;
        if (index < 4096) metrics.writeLagMs.push(lag);
        else { const replace = Math.floor(Math.random() * metrics.completedWrites); if (replace < 4096) metrics.writeLagMs[replace] = lag; }
      });
      return tx;
    };
    (globalThis as unknown as { fixtureTransactions: unknown }).fixtureTransactions = pending;
    (globalThis as unknown as { fixtureMetrics: unknown }).fixtureMetrics = metrics;
  });
  const pages = [];
  for (let i = 0; i < count; i++) { const page = await ctx.newPage(); await page.goto(origin + "/tab-" + i); pages.push(page); }
  const panel = await ctx.newPage(); await panel.goto(base.protocol + "//" + base.host + "/popup.html");
  const at = performance.now();
  const s: Session = await panel.evaluate(async ({ origin }) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url?.startsWith(origin));
    const r = await chrome.runtime.sendMessage({ type: "start", tab: tab!.id, origin, scope: "all-tabs", deepCapture: true, staticContent: false });
    if (!r.ok) throw Error(r.error); return r.value;
  }, { origin });
  const startMs = performance.now() - at;
  await panel.waitForFunction(async (count) => { const r = await chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false });
    return r.value?.active?.tabs?.filter((t: { status: string }) => t.status === "capturing").length >= count;
  }, count, { timeout: 120_000 });
  const attachedMs = performance.now() - at;
  assert.equal(await pages[0]!.evaluate(async () => (await (await fetch("/large")).arrayBuffer()).byteLength), payload.length);
  await pages[1]!.evaluate(async () => { const response = await fetch("/endless"), reader = response.body!.getReader();
    await reader.read(); (window as Window & { fixtureReader?: unknown }).fixtureReader = reader;
  });
  let requests = 0, rounds = 0;
  const processSamples: unknown[] = [];
  const started = performance.now();
  while (performance.now() - started < duration * 1000) {
    await Promise.all(pages.map((page, tab) => page.evaluate(async ({ tab, round }) => {
      localStorage.setItem("soak-" + round, String(tab));
      return (await (await fetch("/api?tab=" + tab + "&round=" + round)).json()).observed;
    }, { tab, round: rounds })));
    rounds++; requests += count;
    if (rounds % 10 === 0) console.log("SOAK", { rounds, requests, elapsedMs: performance.now() - started });
    if (rounds % 30 === 0) {
      processSamples.push({ at: performance.now() - started, ...await browserProcesses(path.join(dir, "profile")) });
      await writeFile(path.join(dir, "process-samples.json"), JSON.stringify(processSamples));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const stopAt = performance.now();
  console.log("SOAK stopping", { directory: dir, session: s.id });
  const debugTimer = setTimeout(() => {
    void sw.evaluate(() => [...(globalThis as unknown as { fixtureTransactions: Map<number, unknown> }).fixtureTransactions.entries()])
      .then((pending) => writeFile(path.join(dir, "pending-transactions.json"), JSON.stringify({ at: Date.now(), pending }, null, 2)))
      .catch(() => {});
  }, 25_000);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const stopped = await Promise.race([
    panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), s.id),
    new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(Error("Whole-session stop exceeded 120 seconds")), 120_000); }),
  ]).finally(() => { clearTimeout(deadline); clearTimeout(debugTimer); });
  assert(stopped.ok, stopped.error);
  const stopMs = performance.now() - stopAt;
  // Persist the actual Stop result before any optional report reads can race a
  // worker/page lifecycle event after a long soak.
  await writeFile(path.join(dir, "stop-result.json"), JSON.stringify({ session: stopped.value, stopMs,
    fixtureRequests: requests, rounds, processSamples }, null, 2));
  // Inspect bounded pages in the extension. Do not serialize an entire soak
  // history through Playwright; failure here must fail acceptance, never skip it.
  const observation = await panel.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      const result = { records: 0, http: 0, large: null as HttpExchange | null, stream: null as HttpExchange | null,
        bodyStates: {} as Record<string, number>, diagnostics: {} as Record<string, number> };
      let after = -1;
      try { for (;;) {
        const rows = await new Promise<StoredSample[]>((resolve, reject) => {
          const r = db.transaction("events").objectStore("events").index("ordered")
            .getAll(IDBKeyRange.bound([id, after], [id, Number.MAX_SAFE_INTEGER], true), 256);
          r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
        });
        if (!rows.length) break;
        result.records += rows.length; after = rows.at(-1)!.id!;
        for (const { event: e } of rows) {
          if (e.kind === "diagnostic") result.diagnostics[e.code] = (result.diagnostics[e.code] ?? 0) + e.count;
          if (e.kind !== "http") continue;
          result.http++;
          result.bodyStates[e.responseBodyState] = (result.bodyStates[e.responseBodyState] ?? 0) + 1;
          if (e.rawUrl.endsWith("/large")) result.large = e;
          if (e.rawUrl.endsWith("/endless")) result.stream = e;
        }
      } return result; } finally { db.close(); }
    }, s.id);
  await writeFile(path.join(dir, "observations.json"), JSON.stringify({ session: stopped.value, stopMs,
    ...observation }, null, 2));
  console.log("SOAK finalized", { stopMs, losses: stopped.value.losses });
  const { large, stream } = observation;
  assert.equal(observation.records, stopped.value.count);
  assert(large); assert.equal(large.responseBody, expected); assert.equal(large.responseBodyState, "captured");
  assert.equal(stream?.responseBodyState, "partial");
  // Independently hash persisted bytes, not just the event's claimed hash.
  const actual = await panel.evaluate(async ({ session, hash }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    try {
      const asset = await new Promise<Asset>((resolve, reject) => { const r = db.transaction("assets").objectStore("assets").get([session, hash]);
        r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      const data = await window.catcherAssetBlob(db, asset);
      return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await data.arrayBuffer())), (v) => v.toString(16).padStart(2, "0")).join("");
    } finally { db.close(); }
  }, { session: s.id, hash: expected });
  assert.equal(actual, expected);
  let writeMetrics: unknown = null;
  try { writeMetrics = await sw.evaluate(() => {
    const { writeLagMs, ...rest } = (globalThis as unknown as { fixtureMetrics: { completedWrites: number; failedWrites: number; maxPending: number; writeLagMs: number[] } }).fixtureMetrics;
    writeLagMs.sort((a, b) => a - b);
    return { ...rest, sampledTransactions: writeLagMs.length, p50CommitMs: writeLagMs[Math.floor(writeLagMs.length * .5)],
      p95CommitMs: writeLagMs[Math.floor(writeLagMs.length * .95)], measurement: "Readwrite transaction creation to completion; reservoir of up to 4096 samples. Includes browser transaction queue wait." };
  }); } catch (error) { console.log("SOAK transaction metric readback unavailable", String(error)); }
  let storage: unknown = null;
  try { storage = await panel.evaluate(() => navigator.storage.estimate()); } catch { /* extension page may close after stop */ }
  const result = { version: VERSION, date: new Date().toISOString(), browser: ctx.browser()?.version(), tabs: count, durationSeconds: duration,
    rounds, requests, observedHttp: observation.http, startMs, attachedMs, stopMs,
    largeBodyBytes: large ? payload.length : null, largeBodySha256: expected,
    bodyStates: observation.bodyStates,
    processSamples, writeMetrics, storage, eventReadback: "passed",
    responseBodyAssertions: "passed", session: stopped.value, directory: dir };
  await writeFile(`docs/soak-${duration}s-${VERSION}.json`, JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} finally { await ctx.close().catch(() => {}); server.closeAllConnections(); server.close(); }
