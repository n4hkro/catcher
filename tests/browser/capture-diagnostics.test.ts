import { installAssetReader } from "./asset-reader";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test("MV3 records transient Storage calls and recovers cached bytes without refetching or unsupported CDP commands", { timeout: 90000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-diagnostics-"));
  const ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  await writeFile(mf, JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*"] }));
  const requests = new Map<string, number>();
  const server = createServer((req, res) => {
    requests.set(req.url!, (requests.get(req.url!) ?? 0) + 1);
    if (req.url === "/cached.png" || req.url === "/uncached.png") {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", req.url === "/cached.png" ? "public, max-age=3600" : "no-store");
      res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/3sAAAAASUVORK5CYII=", "base64")); return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><title>Diagnostics fixture</title><img src="/cached.png"><img src="/uncached.png">');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext],
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  await ctx.addInitScript(installAssetReader);
    t.after(() => ctx.close());
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const worker = new URL(sw.url()), base = worker.protocol + "//" + worker.host;
  // Force the real renderer's resource-miss path while leaving the HTTP cache intact.
  await sw.evaluate(() => {
    const original = chrome.debugger.sendCommand.bind(chrome.debugger);
    chrome.debugger.sendCommand = ((source: chrome.debugger.DebuggerSession, method: string, params?: { url?: string }) => {
      if (method === "Page.getResourceContent" && /\/(?:un)?cached\.png$/.test(params?.url ?? ""))
        return Promise.reject(Error("No resource with given URL found"));
      return original(source, method, params);
    }) as typeof chrome.debugger.sendCommand;
  });
  const page = await ctx.newPage(); await page.goto(origin);
  const panel = await ctx.newPage(); await panel.goto(base + "/popup.html");
  const session = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === origin + "/");
    const r = await chrome.runtime.sendMessage({ type: "start", origin, tab: tab!.id, staticContent: false, deepCapture: true });
    if (!r.ok) throw Error(r.error); return r.value.id as string;
  }, origin);
  assert.equal((await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "snapshot", session }), session)).ok, true);
  await page.evaluate(() => {
    localStorage.setItem("transient", "value-before-remove");
    localStorage.removeItem("transient");
    sessionStorage.setItem("session-key", "session-value");
    sessionStorage.clear();
  });
  const stopped = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), session);
  assert.equal(stopped.ok, true, stopped.error);
  assert.equal(stopped.value.losses["cdp-DOMStorage-enable-unavailable"], undefined, "Unsupported DOMStorage commands must not be sent");
  assert.equal(stopped.value.losses["cdp-storage-change-recorded"], undefined, "Successful storage observations must not be counted as losses");
  assert.equal(requests.get("/cached.png"), 1, "Cache recovery must not reach the server");
  assert.equal(requests.get("/uncached.png"), 1, "Cache misses must not fall back to the server");
  const data = await panel.evaluate(async (session) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const tx = db.transaction(["events", "assets"]);
    const rows = await new Promise<Array<{ event: { kind: string; rawUrl?: string; code?: string; label?: string; hash?: string; purpose?: string } }>>((resolve) => {
      const r = tx.objectStore("events").index("session").getAll(session); r.onsuccess = () => resolve(r.result);
    });
    const assets = await new Promise<Array<{ hash: string; data: Blob }>>((resolve) => {
      const r = db.transaction("assets").objectStore("assets").index("session").getAll(session); r.onsuccess = () => resolve(r.result);
    });
    const storage = await Promise.all(assets.filter((a) => rows.some((r) => r.event.hash === a.hash && r.event.purpose === "storage"))
      .map(async (a) => JSON.parse(await (await window.catcherAssetBlob(db, a as import("../../src/core/protocol").Asset)).text())));
    db.close();
    return { rows, storage };
  }, session);
  const changes = data.storage.filter((s) => s.format === "CATCHER_STORAGE_CHANGE_V1");
  assert(changes.some((s) => s.area === "localStorage" && s.method === "setItem" && s.key === "transient" && s.value === "value-before-remove"));
  assert(changes.some((s) => s.area === "localStorage" && s.method === "removeItem" && s.key === "transient" && s.value === null));
  assert(changes.some((s) => s.area === "sessionStorage" && s.method === "clear" && s.key === null));
  assert(data.rows.some((r) => r.event.rawUrl === origin + "/cached.png" && r.event.label?.includes("http-cache-fallback")));
  assert(!data.rows.some((r) => r.event.rawUrl === origin + "/cached.png" && r.event.code === "renderer-resource-unavailable"));
  assert(data.rows.some((r) => r.event.rawUrl === origin + "/uncached.png" && r.event.code === "renderer-resource-unavailable"));
  assert.equal(await page.evaluate(() => Storage.prototype.setItem.toString().includes("[native code]")), true);

  await panel.setViewportSize({ width: 392, height: 600 });
  await panel.locator("#refresh").click();
  await panel.waitForFunction(() => document.getElementById("stats")!.textContent!.includes("Tamamlandı"));
  assert.equal(await panel.locator("#zip").isEnabled(), true);
  await mkdir("test-results/capture-diagnostics", { recursive: true });
  await panel.screenshot({ path: "test-results/capture-diagnostics/popup.png", fullPage: true });
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true,
    "The collapsed popup must keep the capture and export controls within Chrome's 600px height");
  await panel.locator("#diagnostics summary").click();
  assert.match(await panel.locator("#diagnostics-list").innerText(), /uğursuz cəhdləri/);
  await panel.screenshot({ path: "test-results/capture-diagnostics/popup-details.png", fullPage: true });
  console.log("Capture diagnostics", { chromium: ctx.browser()?.version(), changes: changes.length, losses: stopped.value.losses });
});
