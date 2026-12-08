import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";

test("popup preserves switches across reopen, reflects actual capture flags and keeps history separate from the active mode", { timeout: 120000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-popup-"));
  const ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  await writeFile(mf, JSON.stringify({ ...manifest, host_permissions: ["http://*/*", "https://*/*"] }));
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<!doctype html><title>Popup fixture</title><p>Mode persistence fixture</p>");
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
  t.after(() => ctx.close());
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const worker = new URL(sw.url()), base = worker.protocol + "//" + worker.host;
  const target = await ctx.newPage(); await target.goto(origin);
  await mkdir("test-results/popup-ui", { recursive: true });
  const ready = (panel: Page) => panel.waitForFunction(() => document.body.dataset.ready === "true" &&
    document.getElementById("panel")!.getAttribute("aria-busy") === "false");
  async function openPanel() {
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 420, height: 600 });
    // A popup normally sees the underlying site as the active tab. This test
    // opens its document as a page, so emulate only that tabs.query context.
    // Permissions, session flags, preferences and capture all use real APIs.
    await panel.addInitScript((origin) => {
      const original = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = ((query: chrome.tabs.QueryInfo) => query.active && query.currentWindow
        ? original({}).then((tabs) => tabs.filter((tab) => tab.url === origin + "/"))
        : original(query)) as typeof chrome.tabs.query;
    }, origin);
    await panel.goto(base + "/popup.html");
    await ready(panel);
    return panel;
  }
  let panel = await openPanel();
  assert.equal(await panel.getByRole("switch").count(), 2);
  assert.equal(await panel.locator('input[type="checkbox"]').count(), 0);
  assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "true");
  await panel.screenshot({ path: "test-results/popup-ui/idle.png", fullPage: true });
  const oldSession = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((tab) => tab.url === origin + "/");
    const start = await chrome.runtime.sendMessage({ type: "start", origin, tab: tab!.id, staticContent: false, deepCapture: false });
    if (!start.ok) throw Error(start.error);
    const stopped = await chrome.runtime.sendMessage({ type: "stop", session: start.value.id });
    if (!stopped.ok) throw Error(stopped.error);
    return start.value.id as string;
  }, origin);
  await panel.locator("#refresh").click(); await ready(panel);
  // A saved choice to turn deep capture off must persist too.
  await panel.getByRole("switch", { name: "Dərin toplama" }).click(); await ready(panel);
  // Exercise native button keyboard behavior as well as pointer interaction.
  await panel.getByRole("switch", { name: "Dərin toplama" }).focus();
  await panel.keyboard.press("Space"); await ready(panel);
  await panel.getByRole("switch", { name: "Statik resurslar" }).click(); await ready(panel);
  assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "true");
  assert.equal(await panel.locator("#static").getAttribute("aria-checked"), "true");
  await panel.close();
  panel = await openPanel();
  for (const id of ["deep", "static"]) {
    assert.equal(await panel.locator("#" + id).getAttribute("aria-checked"), "true", "Saved switch reset after popup closed: " + id);
    assert.equal(await panel.locator("#" + id).isEnabled(), true);
  }
  await panel.locator("#start").click(); await ready(panel);
  const state = await panel.evaluate(() => chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false }));
  assert.equal(state.ok, true, state.error);
  assert.equal(state.value.active.deepCapture, true);
  assert.equal(state.value.active.staticContent, true);
  assert.equal(state.value.active.scope, "all-tabs");
  assert.equal(state.value.observedOrigins, undefined, "Live counter refresh must skip history enumeration");
  const activeId = state.value.active.id;
  assert.match(await panel.locator("#capture-title").innerText(), /Dərin toplama aktivdir/);
  for (const id of ["deep", "static"]) assert.equal(await panel.locator("#" + id).isDisabled(), true);
  // Conflicting defaults must never masquerade as the active capture's flags.
  await panel.evaluate(() => chrome.storage.local.set({ "catcher-popup-preferences": { deepCapture: false, staticContent: false } }));
  await panel.close();
  panel = await openPanel();
  for (const id of ["deep", "static"]) {
    assert.equal(await panel.locator("#" + id).getAttribute("aria-checked"), "true");
    assert.equal(await panel.locator("#" + id).isDisabled(), true);
  }
  assert.equal(await panel.locator("#sessions").inputValue(), activeId);
  await panel.screenshot({ path: "test-results/popup-ui/active.png", fullPage: true });
  await panel.locator("#sessions").selectOption(oldSession);
  assert.match(await panel.locator("#session-mode").innerText(), /İnventar rejimi · Statik resurslar: Bağlı/);
  assert.match(await panel.locator("#capture-title").innerText(), /Dərin toplama aktivdir/);
  assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "true");
  assert.equal(await panel.locator("#zip").isEnabled(), true);
  await panel.screenshot({ path: "test-results/popup-ui/history-while-active.png", fullPage: true });
  // End the capture outside this popup: automatic status refresh must follow it.
  const stopped = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), activeId);
  assert.equal(stopped.ok, true, stopped.error);
  await panel.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#deep")!.disabled);
  assert.match(await panel.locator("#mode-hint").innerText(), /Növbəti sessiya/);
  assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "false");
  assert.equal(await panel.locator("#static").getAttribute("aria-checked"), "false");
  assert.equal(await panel.locator("#stop").isDisabled(), true);
  await panel.locator("#sessions").selectOption(activeId);
  assert.match(await panel.locator("#session-mode").innerText(), /Dərin toplama · Statik resurslar: Açıq/);
  for (const width of [420, 392, 320]) {
    await panel.setViewportSize({ width, height: 600 });
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Horizontal overflow at " + width);
    if (width >= 392) assert.equal(await panel.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, "Collapsed popup exceeds 600px at " + width);
    await panel.screenshot({ path: "test-results/popup-ui/completed-" + width + ".png", fullPage: true });
  }
  await panel.setViewportSize({ width: 420, height: 600 });
  await panel.getByRole("switch", { name: "Statik resurslar" }).click(); await ready(panel);
  await panel.close();
  panel = await openPanel();
  assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "false");
  assert.equal(await panel.locator("#static").getAttribute("aria-checked"), "true", "Independent static-only defaults must persist too");
  assert.equal(await panel.locator("#start").isEnabled(), true);
  await panel.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((message: { type?: string }) => message.type === "state"
      ? Promise.reject(Error("Fixture connection interrupted")) : original(message)) as typeof chrome.runtime.sendMessage;
    (globalThis as unknown as { restoreTransport: () => void }).restoreTransport = () => { chrome.runtime.sendMessage = original; };
  });
  await panel.waitForFunction(() => document.getElementById("live-status")!.textContent === "Bağlantı yoxdur");
  assert.equal(await panel.locator("#start").isDisabled(), true);
  assert.equal(await panel.locator("#static").isDisabled(), true);
  assert.equal(await panel.locator("#static").getAttribute("aria-checked"), "true");
  await panel.evaluate(() => (globalThis as unknown as { restoreTransport: () => void }).restoreTransport());
  await panel.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#start")!.disabled);
  await panel.locator("#sessions").selectOption(activeId);
  const [exportPage] = await Promise.all([ctx.waitForEvent("page"), panel.locator("#zip").click()]);
  await exportPage.waitForFunction(() => document.querySelector<HTMLButtonElement>("button")?.disabled === false);
  assert.match(await exportPage.locator("#session-mode").innerText(), /Dərin toplama · Statik resurslar: Açıq/);
  await exportPage.screenshot({ path: "test-results/popup-ui/export.png", fullPage: true });
  console.log("Popup lifecycle", { chromium: ctx.browser()?.version(), keyboard: "Space", reopen: "saved and active modes retained", polling: "external stop detected" });
});
