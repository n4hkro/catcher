import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test("inspector pages records, filters by tab and renders hostile content as text", { timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-inspect-")), ext = path.resolve(".output/chrome-mv3");
  const ctx = await chromium.launchPersistentContext(dir, { headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"] });
  t.after(async () => { await ctx.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const worker = new URL(sw.url()), base = worker.protocol + "//" + worker.host, page = await ctx.newPage();
  await page.goto(base + "/popup.html");
  await page.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const tx = db.transaction(["sessions", "events"], "readwrite"), now = Date.now();
    tx.objectStore("sessions").put({ id: "fixture-inspect", tab: 1, scope: "tab", origin: "https://inspect.test", origins: ["https://inspect.test"],
      created: now, ended: now, status: "completed", count: 205, assetCount: 0, assetBytes: 0, losses: {}, staticContent: false, deepCapture: false });
    for (let i = 0; i < 205; i++) tx.objectStore("events").add({ session: "fixture-inspect", at: now, tab: i % 2 + 1, frame: 0,
      source: "extension", document: "fixture", page: null, event: { kind: "diagnostic", code: "row-" + i, count: 1,
        detail: '<img src=x onerror="window.hostile=true">' } });
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }); db.close();
  });
  await page.goto(base + "/inspect.html");
  await page.waitForFunction(() => document.querySelectorAll("article").length === 100);
  assert.equal(await page.locator("#records img").count(), 0);
  await page.locator("#next").click();
  await page.waitForFunction(() => document.querySelector("summary")?.textContent?.startsWith("101 ·"));
  await page.locator("#tab").fill("2"); await page.locator("#tab").press("Tab");
  await page.waitForFunction(() => document.querySelectorAll("article").length === 50);
  assert((await page.locator("summary").allTextContents()).every((s) => s.includes("Tab 2")));
  await page.locator("#tab").fill(""); await page.locator("#tab").press("Tab");
  await page.waitForFunction(() => document.querySelectorAll("article").length === 100);
  await page.locator("#next").click(); await page.waitForFunction(() => document.querySelectorAll("article").length === 5);
  assert.equal(await page.evaluate(() => (window as Window & { hostile?: boolean }).hostile), undefined);
});
