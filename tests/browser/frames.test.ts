import { installAssetReader } from "./asset-reader";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import type { Evidence } from "../../src/core/protocol";

test("MV3 preserves inherited frame DOM/MHTML and reports opaque and foreign frame exclusions", { timeout: 90000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-frames-"));
  let ctx: BrowserContext | undefined;
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (req.url === "/spoofed-sources") {
      const owner = "http://" + req.headers.host!.replace("localhost", "127.0.0.1");
      res.end(`<!doctype html><title>Unapproved source fixture</title>
        <style>body{--unapproved:"foreign-css-probe"}/*# sourceURL=${owner}/pretend.css */</style>
        <script>window.unapprovedSourceReady=true;window.sourceFixture="foreign-script-probe";
        //# sourceURL=${owner}/pretend.js
        </script>`);
      return;
    }
    res.end(req.url === "/sandbox-frame" ? "<!doctype html><p>opaque-frame-body-sentinel</p>"
      : req.url === "/foreign" ? "<!doctype html><p>foreign-frame-body-sentinel</p>"
      : '<!doctype html><title>Frame fixture</title><main>parent-frame-fixture</main><iframe name="votingFrame"></iframe><iframe name="srcdoc" srcdoc="<p>inherited-srcdoc-fixture</p>"></iframe>');
  });
  t.after(async () => {
    await ctx?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const origin = "http://127.0.0.1:" + addr.port;
  const ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const manifestPath = path.join(ext, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*"] }));
  ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext],
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  await ctx.addInitScript(installAssetReader);
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const page = await ctx.newPage();
  await page.goto(origin);
  await page.evaluate(async () => {
    const blank = document.querySelector<HTMLIFrameElement>('iframe[name="votingFrame"]')!.contentDocument!;
    blank.body.textContent = "inherited-blank-fixture";
    const nested = blank.createElement("iframe");
    blank.body.append(nested);
    nested.contentDocument!.body.textContent = "inherited-nested-fixture";
    const frame = document.createElement("iframe");
    frame.name = "blob";
    frame.src = URL.createObjectURL(new Blob(["<!doctype html><p>inherited-blob-fixture</p>"], { type: "text/html" }));
    await new Promise<void>((resolve) => { frame.onload = () => resolve(); document.body.append(frame); });
  });
  const panel = await ctx.newPage();
  // URL.origin is "null" for chrome-extension URLs in Node's URL parser.
  const workerUrl = new URL(worker.url());
  await panel.goto(workerUrl.protocol + "//" + workerUrl.host + "/popup.html");
  const session = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((tab) => tab.url === origin + "/");
    const response = await chrome.runtime.sendMessage({ type: "start", origin, tab: tab!.id, staticContent: false, deepCapture: true });
    if (!response.ok) throw Error(response.error);
    return response.value.id as string;
  }, origin);
  const snapshot = () => panel.evaluate(async (session) => {
    const result = await chrome.runtime.sendMessage({ type: "snapshot", session });
    if (!result.ok) throw Error(result.error);
  }, session);
  const read = () => panel.evaluate(async (session) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("catcher-inventory-v2");
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<Array<{ id: number; event: Evidence }>>((resolve, reject) => {
      const request = db.transaction("events").objectStore("events").index("session").getAll(session);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const assets = await new Promise<Array<{ hash: string; data: Blob }>>((resolve, reject) => {
      const request = db.transaction("assets").objectStore("assets").index("session").getAll(session);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const text = Object.fromEntries(await Promise.all(assets.filter((a) => rows.some((r) => r.event.kind === "asset" && r.event.hash === a.hash &&
      ["dom", "mhtml", "script", "stylesheet", "storage"].includes(r.event.purpose ?? ""))).map(async (a) => [a.hash, await (await window.catcherAssetBlob(db, a as import("../../src/core/protocol").Asset)).text()])));
    db.close();
    return { rows, text };
  }, session);
  await page.evaluate(() => {
    for (const name of ["votingFrame", "srcdoc", "blob"]) {
      const storage = document.querySelector<HTMLIFrameElement>('iframe[name="' + name + '"]')!.contentWindow!.localStorage;
      storage.setItem("inherited-native-" + name, "transient-frame-" + name);
      storage.removeItem("inherited-native-" + name);
    }
  });
  await snapshot();
  const initial = await read();
  assert(initial.rows.some((r) => r.event.kind === "asset" && r.event.purpose === "storage" &&
    (initial.text[r.event.hash] ?? "").includes('"url":"about:')),
    "Inherited frames must retain full storage snapshots, not only live Storage hooks: " + JSON.stringify(initial.rows.filter((r) => r.event.kind === "diagnostic")));
  for (const name of ["votingFrame", "srcdoc", "blob"])
    assert(initial.rows.some((r) => r.event.kind === "asset" && r.event.purpose === "storage" &&
      initial.text[r.event.hash]?.includes("transient-frame-" + name)), "Inherited live storage missing: " + name);
  const inventoryNodes = initial.rows.flatMap((r) => r.event.kind === "dom" && r.event.mode === "snapshot" ? r.event.nodes : []);
  for (const sentinel of ["inherited-blank-fixture", "inherited-srcdoc-fixture", "inherited-nested-fixture", "inherited-blob-fixture"])
    assert(inventoryNodes.some((n) => n.text === sentinel), "Typed inventory missing initial inherited DOM: " + sentinel);
  const mhtml = initial.rows.filter((r) => r.event.kind === "asset" && r.event.purpose === "mhtml");
  assert(mhtml.length > 0, JSON.stringify(initial.rows.filter((r) => r.event.kind === "diagnostic")));
  const dom = initial.rows.filter((r) => r.event.kind === "asset" && r.event.purpose === "dom")
    .map((r) => initial.text[(r.event as { hash: string }).hash] ?? "").join("\n");
  for (const sentinel of ["inherited-blank-fixture", "inherited-srcdoc-fixture", "inherited-nested-fixture", "inherited-blob-fixture"]) {
    assert(dom.includes(sentinel), "DOM missing " + sentinel);
    assert(mhtml.some((r) => initial.text[(r.event as { hash: string }).hash]?.includes(sentinel)), "MHTML missing " + sentinel);
  }
  assert(!initial.rows.some((r) => r.event.kind === "diagnostic" &&
    ["mhtml-frame-origin-unavailable", "cdp-snapshot-frame-excluded"].includes(r.event.code)));
  const before = Math.max(...initial.rows.map((r) => r.id));
  await page.evaluate(async (port) => {
    await Promise.all(["sandbox", "foreign"].map((kind) => new Promise<void>((resolve) => {
      const frame = document.createElement("iframe");
      frame.name = kind;
      if (kind === "sandbox") { frame.sandbox.add("allow-scripts"); frame.src = "/sandbox-frame"; }
      else frame.src = "http://localhost:" + port + "/foreign";
      frame.onload = () => resolve();
      document.body.append(frame);
    })));
  }, addr.port);
  await snapshot();
  const final = await read();
  const after = final.rows.filter((r) => r.id > before);
  assert(!after.some((r) => r.event.kind === "asset" && r.event.purpose === "mhtml"), "MHTML must not include excluded OOPIFs");
  const diagnostics = after.map((r) => r.event).filter((e): e is Extract<Evidence, { kind: "diagnostic" }> =>
    e.kind === "diagnostic" && e.code === "mhtml-frame-origin-unavailable");
  assert(diagnostics.some((e) => e.rawUrl?.endsWith("/sandbox-frame") && ["://", "null"].includes(e.securityOrigin ?? "") && e.frameId && e.targetSession), JSON.stringify(diagnostics));
  assert(diagnostics.some((e) => e.rawUrl?.includes("localhost") && e.securityOrigin?.includes("localhost")));
  const afterDom = after.filter((r) => r.event.kind === "asset" && r.event.purpose === "dom")
    .map((r) => final.text[(r.event as { hash: string }).hash] ?? "").join("\n");
  assert(afterDom.includes("inherited-blank-fixture"));
  assert(!afterDom.includes("opaque-frame-body-sentinel"));
  assert(!afterDom.includes("foreign-frame-body-sentinel"));
  const recorded = JSON.stringify(after);
  assert(!recorded.includes("opaque-frame-body-sentinel"), "Opaque frame content must not enter inventory records");
  assert(!recorded.includes("foreign-frame-body-sentinel"), "Foreign frame content must not enter inventory records");
  const beforeSpoof = Math.max(...final.rows.map((row) => row.id));
  await page.goto(origin.replace("127.0.0.1", "localhost") + "/spoofed-sources");
  await page.waitForFunction(() => (window as unknown as { unapprovedSourceReady: boolean }).unapprovedSourceReady);
  const stopped = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), session);
  assert(stopped.ok, stopped.error);
  const completed = await read();
  const sourceTexts = completed.rows.filter((row) => row.id > beforeSpoof && row.event.kind === "asset" &&
    ["script", "stylesheet"].includes(row.event.purpose ?? ""))
    .map((row) => completed.text[(row.event as { hash: string }).hash] ?? "").join("\n");
  console.log("unapproved sourceURL probes", {
    script: sourceTexts.includes("foreign-script-probe"), stylesheet: sourceTexts.includes("foreign-css-probe"),
  });
  assert(!sourceTexts.includes("foreign-script-probe"), "A sourceURL comment must not authorize JavaScript from an unapproved document");
  assert(!sourceTexts.includes("foreign-css-probe"), "A sourceURL comment must not authorize CSS from an unapproved document");
  console.log("frame coverage", JSON.stringify({ inheritedMhtmlSnapshots: mhtml.length, excludedFrameDiagnostics: diagnostics.length, losses: stopped.value.losses }));
});
