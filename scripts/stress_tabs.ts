import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { createHash } from "node:crypto";
import type { Session, StoredSample } from "../src/core/protocol";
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
  let rows: StoredSample[] = [];
  try {
    rows = await panel.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      return new Promise<StoredSample[]>((resolve, reject) => {
        const tx = db.transaction("events"); const r = tx.objectStore("events").index("session").getAll(id);
        r.onsuccess = () => { db.close(); resolve(r.result); }; r.onerror = () => { db.close(); reject(r.error); };
      });
    }, s.id);
  } catch (error) { console.log("SOAK event readback unavailable", String(error)); }
  const http = rows.map((r) => r.event).filter((e) => e.kind === "http");
  await writeFile(path.join(dir, "observations.json"), JSON.stringify({ session: stopped.value, stopMs,
    http: http.length, endless: rows.filter((r) => JSON.stringify(r.event).includes("/endless")),
    diagnostics: rows.filter((r) => r.event.kind === "diagnostic") }, null, 2));
  console.log("SOAK finalized", { stopMs, losses: stopped.value.losses });
  const large = http.find((e) => e.rawUrl.endsWith("/large"));
  if (rows.length) { assert(large); assert.equal(large.responseBody, expected); assert.equal(large.responseBodyState, "captured"); }
  const stream = http.find((e) => e.rawUrl.endsWith("/endless"));
  if (rows.length) assert.equal(stream?.responseBodyState, "partial");
  let writeMetrics: unknown = null;
  try { writeMetrics = await sw.evaluate(() => {
    const { writeLagMs, ...rest } = (globalThis as unknown as { fixtureMetrics: { completedWrites: number; failedWrites: number; maxPending: number; writeLagMs: number[] } }).fixtureMetrics;
    writeLagMs.sort((a, b) => a - b);
    return { ...rest, sampledTransactions: writeLagMs.length, p50CommitMs: writeLagMs[Math.floor(writeLagMs.length * .5)],
      p95CommitMs: writeLagMs[Math.floor(writeLagMs.length * .95)], measurement: "Readwrite transaction creation to completion; reservoir of up to 4096 samples. Includes browser transaction queue wait." };
  }); } catch (error) { console.log("SOAK transaction metric readback unavailable", String(error)); }
  let storage: unknown = null;
  try { storage = await panel.evaluate(() => navigator.storage.estimate()); } catch { /* extension page may close after stop */ }
  const result = { version: "2.6.0", date: new Date().toISOString(), browser: ctx.browser()?.version(), tabs: count, durationSeconds: duration,
    rounds, requests, observedHttp: rows.length ? http.length : null, startMs, attachedMs, stopMs,
    largeBodyBytes: large ? payload.length : null, largeBodySha256: expected,
    bodyStates: Object.fromEntries(["captured", "partial", "unavailable", "oversize", "budget"].map((state) => [state, http.filter((e) => e.responseBodyState === state).length])),
    processSamples, writeMetrics, storage, eventReadback: rows.length ? "passed" : "unavailable-after-stop",
    responseBodyAssertions: rows.length ? "passed" : "not-run", session: stopped.value, directory: dir };
  await writeFile(`docs/soak-${duration}s-2.6.0.json`, JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} finally { await ctx.close().catch(() => {}); server.closeAllConnections(); server.close(); }
