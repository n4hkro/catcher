import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import type { Session } from "../../src/core/protocol";

test("popup persists opt-in policies and time threshold stops capture with the popup closed", { timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-policy-")), ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(mf, JSON.stringify(manifest));
  const server = createServer((_req, res) => { res.setHeader("Content-Type", "text/html"); res.end("<!doctype html><title>Policy</title><p>policy</p>"); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), { headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"] });
  t.after(async () => { await ctx.close(); server.closeAllConnections(); server.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const target = await ctx.newPage(); await target.goto(origin);
  const panel = await ctx.newPage(), url = sw.url().replace(/[^/]+$/, "popup.html");
  await panel.goto(url); await panel.waitForFunction(() => document.body.dataset.ready === "true");
  await panel.locator("summary").filter({ hasText: "Vaxt, məzmun" }).click();
  await panel.locator("#duration").fill("0.1"); await panel.locator("#duration").press("Tab");
  await panel.waitForFunction(async () => ((await chrome.storage.local.get("catcher-popup-preferences"))["catcher-popup-preferences"] as { policy?: { maxDurationMs?: number } })?.policy?.maxDurationMs === 6000);
  await panel.reload(); await panel.waitForFunction(() => document.body.dataset.ready === "true");
  assert.equal(await panel.locator("#duration").inputValue(), "0.1");
  const s: Session = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === origin + "/");
    const r = await chrome.runtime.sendMessage({ type: "start", tab: tab!.id, origin, staticContent: false, deepCapture: false,
      policy: { maxDurationMs: 6000, maxBytes: null, largeResponses: "bounded" } });
    if (!r.ok) throw Error(r.error); return r.value;
  }, origin);
  await panel.close();
  // Wait on the live worker, with no popup polling or host page mutations.
  await new Promise((resolve) => setTimeout(resolve, 7500));
  const inspect = await ctx.newPage(); await inspect.goto(url);
  const stopped = await inspect.evaluate(async (id) => {
    const r = await chrome.runtime.sendMessage({ type: "state", includeObservedOrigins: false });
    return r.value.sessions.find((s: Session) => s.id === id) as Session;
  }, s.id);
  assert.equal(stopped.status, "completed"); assert.equal(stopped.stopReason, "duration");
  assert.equal(stopped.losses["capture-policy-stop"], undefined);
  assert.equal(stopped.diagnostics?.["capture-policy-stop"], 1);
});
