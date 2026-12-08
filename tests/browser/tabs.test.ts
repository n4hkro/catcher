import { installAssetReader } from "./asset-reader";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import type { Asset, Session, StoredSample } from "../../src/core/protocol";

test("all-tabs captures existing tabs, new tabs/windows and cross-origin navigation; closing every site keeps the session alive", { timeout: 150000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-tabs-"));
  const ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  await writeFile(mf, JSON.stringify({ ...manifest, host_permissions: ["http://*/*", "https://*/*"] }));
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url?.startsWith("/api")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ body: "response-for-" + new URL(req.url, "http://fixture").searchParams.get("tab") }));
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><title>Tab fixture</title><main>Fixture ' + req.url + '</main><script>window.fixtureState={page:location.pathname};</script>');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port, other = "http://localhost:" + address.port;
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"],
  });
  await ctx.addInitScript(installAssetReader);
    t.after(() => ctx.close());
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const workerUrl = new URL(worker.url()), base = workerUrl.protocol + "//" + workerUrl.host;
  const first = await ctx.newPage(), second = await ctx.newPage();
  await first.goto(origin + "/first"); await second.goto(other + "/second");
  const blocked = await ctx.newPage(); await blocked.goto(origin + "/blocked");
  const panel = await ctx.newPage(); await panel.goto(base + "/popup.html");
  const blockedId = await panel.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)!.id!, blocked.url());
  await worker.evaluate((blockedId) => {
    const attach = chrome.debugger.attach.bind(chrome.debugger);
    chrome.debugger.attach = ((target: chrome.debugger.Debuggee, version: string) => target.tabId === blockedId
      ? Promise.reject(Error("Fixture: another debugger owns this tab")) : attach(target, version)) as typeof chrome.debugger.attach;
  }, blockedId);
  const start = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === origin + "/first");
    return chrome.runtime.sendMessage({ type: "start", tab: tab!.id, origin, scope: "all-tabs", deepCapture: true, staticContent: false });
  }, origin);
  assert.equal(start.ok, true, start.error);
  assert.equal(start.value.tabs.find((tab: { id: number }) => tab.id === blockedId).status, "unavailable");
  assert.equal(start.value.losses["tab-capture-unavailable"], 1, "One unavailable tab must not stop other tabs");
  const session = start.value.id as string;
  const state = async () => (await panel.evaluate(() => chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false }))).value.active as Session | undefined;
  const ids = new Map<string, number>();
  async function until(check: () => Promise<boolean>, label: string) {
    const deadline = Date.now() + 20000;
    while (!await check()) {
      if (Date.now() >= deadline) {
        console.log("Capture state at failure", await state());
        assert.fail(label);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  async function exercise(page: Page, key: string) {
    const id = await panel.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)!.id!, page.url());
    ids.set(key, id);
    await until(() => panel.evaluate(async (id) => {
      const { value } = await chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false });
      return value.active?.tabs?.some((tab: { id: number; status: string }) => tab.id === id && tab.status === "capturing");
    }, id), "Tab did not become ready: " + key);
    await page.evaluate(async (key) => {
      localStorage.setItem(key, "transient-" + key); localStorage.removeItem(key);
      const p = document.createElement("p"); p.textContent = "DOM-" + key; document.body.append(p);
      await (await fetch("/api?tab=" + key)).text();
    }, key);
    await until(() => panel.evaluate(async ({ session, id, key }) => {
      const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); });
      const rows = await new Promise<StoredSample[]>((resolve) => { const r = db.transaction("events").objectStore("events").index("session").getAll(session); r.onsuccess = () => resolve(r.result); });
      db.close();
      return rows.some((row) => row.tab === id && row.event.kind === "http" && row.event.rawUrl.endsWith("/api?tab=" + key) && row.event.responseBodyState === "captured") &&
        rows.some((row) => row.tab === id && row.event.kind === "dom" && JSON.stringify(row.event).includes("DOM-" + key));
    }, { session, id, key }), "HTTP body and DOM not captured in " + key);
  }
  await exercise(first, "existing-first"); await exercise(second, "existing-second");
  // Terminate only this disposable profile's extension worker. Recovery must
  // reconnect each tab's own debugger marker and native observer state.
  const cdp = await ctx.browser()!.newBrowserCDPSession();
  const targets = await cdp.send("Target.getTargets");
  const background = targets.targetInfos.find((target) => target.type === "service_worker" && target.url === worker.url());
  assert(background);
  assert.equal((await cdp.send("Target.closeTarget", { targetId: background.targetId })).success, true);
  const resumed = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "snapshot", session }), session);
  assert.equal(resumed.ok, true, resumed.error);
  await cdp.detach();
  assert.equal((await state())?.id, session);
  await exercise(first, "recovered-first"); await exercise(second, "recovered-second");
  const newlyOpened = await ctx.newPage(); await newlyOpened.goto(origin + "/new-tab");
  await exercise(newlyOpened, "new-tab");
  const [newWindow] = await Promise.all([
    ctx.waitForEvent("page"), panel.evaluate((url) => chrome.windows.create({ url }), other + "/new-window"),
  ]);
  await newWindow.waitForLoadState(); await exercise(newWindow, "new-window");
  await second.goto(origin + "/changed-origin"); await exercise(second, "changed-origin");
  await first.close();
  assert.equal((await state())?.id, session, "Closing the starting tab must not stop the session");
  await exercise(second, "after-first-closed");
  for (const page of ctx.pages()) if (page !== panel) await page.close();
  assert.equal((await state())?.status, "active", "A capture remains armed when all site tabs are closed");
  const later = await ctx.newPage(); await later.goto(other + "/later"); await exercise(later, "after-all-closed");
  await panel.locator("#refresh").click();
  await panel.setViewportSize({ width: 420, height: 600 });
  await panel.locator("#tab-coverage summary").click();
  await mkdir("test-results/all-tabs", { recursive: true });
  await panel.screenshot({ path: "test-results/all-tabs/active.png", fullPage: true });
  const stopped = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), session);
  assert.equal(stopped.ok, true, stopped.error);
  assert.equal(stopped.value.scope, "all-tabs");
  const result = await panel.evaluate(async (session) => {
    const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open("catcher-inventory-v2"); r.onsuccess = () => resolve(r.result); });
    const rows = await new Promise<StoredSample[]>((resolve) => { const r = db.transaction("events").objectStore("events").index("session").getAll(session); r.onsuccess = () => resolve(r.result); });
    const files = await new Promise<Asset[]>((resolve) => { const r = db.transaction("assets").objectStore("assets").index("session").getAll(session); r.onsuccess = () => resolve(r.result); });
    const result = { rows, text: Object.fromEntries(await Promise.all(files.filter((f) => f.mime.includes("json")).map(async (f) => [f.hash, await (await window.catcherAssetBlob(db, f as import("../../src/core/protocol").Asset)).text()]))) as Record<string, string> };
    db.close();
    return result;
  }, session);
  await writeFile("test-results/all-tabs/observations.json", JSON.stringify({ session: stopped.value, ...result }, null, 2));
  for (const [key, id] of ids) {
    const row = result.rows.find((row) => row.tab === id && row.event.kind === "http" && row.event.rawUrl.endsWith("/api?tab=" + key));
    assert(row?.event.kind === "http" && row.event.responseBody, "Missing HTTP body for " + key);
    assert.equal(JSON.parse(result.text[row.event.responseBody]!).body, "response-for-" + key);
    assert(result.rows.some((row) => row.tab === id && row.event.kind === "asset" && row.event.purpose === "storage" &&
      result.text[row.event.hash]?.includes("transient-" + key)), "Native storage hook missing in " + key);
  }
  assert(result.rows.every((row) => Number.isInteger(row.tab)), "Every observation must identify its source tab");
  assert.equal(stopped.value.tabs.find((tab: { id: number }) => tab.id === ids.get("existing-first")).status, "closed");
  const before = stopped.value.count;
  await later.evaluate(async () => { await fetch("/api?tab=after-stop"); document.body.textContent = "AFTER STOP"; });
  const completed = (await panel.evaluate(() => chrome.runtime.sendMessage({ type: "state" }))).value.sessions.find((s: Session) => s.id === session);
  assert.equal(completed.count, before, "Completed sessions must not accept subsequent events");
  console.log("All tabs", { chromium: ctx.browser()?.version(), observedTabs: stopped.value.tabs.length, scenarios: [...ids.keys()], rows: result.rows.length });
});
