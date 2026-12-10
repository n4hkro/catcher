import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test("large session deletion resumes after the panel and worker close", { timeout: 120_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-delete-browser-")), ext = path.resolve(".output/chrome-mv3");
  const ctx = await chromium.launchPersistentContext(dir, {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext],
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  t.after(async () => { await ctx.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const workerUrl = new URL(sw.url()), base = workerUrl.protocol + "//" + workerUrl.host;
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.confirm = () => true; });
  await page.goto(base + "/popup.html");
  await page.waitForFunction(() => document.body.dataset.ready === "true");
  const ids = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("catcher-inventory-v2");
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const target = crypto.randomUUID(), survivor = crypto.randomUUID(), owner = "delete-test-" + crypto.randomUUID();
    const tx = db.transaction(["sessions", "events", "assets", "chunks", "receipts", "journal"], "readwrite");
    const sessions = tx.objectStore("sessions"), events = tx.objectStore("events");
    for (const [id, origin] of [[target, "https://delete.fixture.test"], [survivor, "https://keep.fixture.test"]]) {
      const now = Date.now();
      sessions.put({ id, tab: 1, scope: "tab", origin, origins: [origin], created: now, ended: now, status: "completed",
        staticContent: false, deepCapture: false, count: id === target ? 6_001 : 1, assetBytes: id === target ? 90_000 : 0,
        assetCount: id === target ? 1 : 0, losses: {}, tabs: [{ id: 1, origin, opened: now, status: "completed" }] });
      events.add({ session: id, at: now, tab: 1, frame: 0, source: "extension", document: "fixture", page: null,
        event: { kind: "diagnostic", code: "fixture", count: 1, outcome: "info" } });
    }
    for (let i = 0; i < 6_000; i++) events.add({ session: target, at: i, tab: 1, frame: 0, source: "extension",
      document: "fixture", page: null, event: { kind: "diagnostic", code: "fixture", count: 1, outcome: "info" } });
    tx.objectStore("receipts").put({ session: target, producer: "fixture", sequence: 1299 });
    tx.objectStore("assets").put({ session: target, hash: "fixture-hash", chunkId: owner, chunks: 300,
      bytes: 90_000, mime: "application/octet-stream", complete: true });
    for (let i = 0; i < 300; i++) tx.objectStore("chunks").put({ owner, part: i, data: new Uint8Array(300) });
    tx.objectStore("journal").put({ id: "fixture-journal-" + target, session: target, url: "https://delete.fixture.test/a",
      mime: "application/octet-stream", tab: 1, source: "debugger", created: Date.now(), bytes: 300, chunks: 1, state: "interrupted" });
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
    db.close(); return { target, survivor, owner };
  });
  await page.locator("#refresh").click();
  await page.locator("#sessions").selectOption(ids.target);
  await page.locator("#delete").click();
  await page.waitForFunction(() => document.getElementById("status")?.textContent?.includes("Silinmə başladıldı"));
  await page.waitForFunction((id) => new Promise<boolean>((resolve, reject) => {
    const request = indexedDB.open("catcher-inventory-v2");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("sessions");
      const get = tx.objectStore("sessions").get(id);
      get.onsuccess = () => { db.close(); resolve(!!get.result?.deleteRequested); };
    };
  }), ids.target);
  await page.close();
  await sw.evaluate(() => self.close()).catch(() => {});
  const inspect = await ctx.newPage();
  await inspect.goto(base + "/inspect.html");
  await inspect.evaluate(() => chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false }));
  const readTarget = () => inspect.evaluate((id) => new Promise<{ deleteRequested?: number; deletion?: { error?: string } } | null>((resolve, reject) => {
    const request = indexedDB.open("catcher-inventory-v2");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("sessions"), get = tx.objectStore("sessions").get(id);
      get.onerror = () => reject(get.error);
      get.onsuccess = () => { const value = get.result; db.close(); resolve(value ? { deleteRequested: value.deleteRequested, deletion: value.deletion } : null); };
    };
  }), ids.target);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const value = await readTarget();
    if (!value) break;
    if (value.deletion?.error) throw new Error("Deletion failed after worker shutdown: " + value.deletion.error);
    await inspect.waitForTimeout(250);
  }
  assert.equal(await readTarget(), null, "Deletion must survive worker shutdown");
  await inspect.reload();
  assert.equal(await inspect.locator("#session option").count(), 1, "Only the preserved session remains in the records page");
});
