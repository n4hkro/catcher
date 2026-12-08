import { installAssetReader } from "./asset-reader";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test(
  "unpacked MV3 observes only the selected tab, persists changes and drains typed records",
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-inventory-"));
    const ext = path.join(dir, "extension");
    await cp(".output/chrome-mv3", ext, { recursive: true });
    const mf = path.join(ext, "manifest.json"),
      m = JSON.parse(await readFile(mf, "utf8"));
    assert.deepEqual(m.host_permissions ?? [], []);
    assert.equal(m.content_scripts, undefined);
    const server = createServer((req, res) => {
      res.setHeader(
        "Content-Type",
        req.url === "/style.css" ? "text/css" : "text/html",
      );
      res.end(
        req.url === "/style.css"
          ? "p{color:red}"
          : req.url === "/sandbox-frame"
            ? "<!doctype html><p>inventory-opaque-sentinel</p>"
          : req.url === "/foreign-frame"
            ? "<!doctype html><p>inventory-foreign-sentinel</p>"
          : '<!doctype html><title>Fixture</title><link rel="stylesheet" href="/style.css"><template><p>Declared</p></template><main><p>Visible</p></main><iframe name="blank"></iframe><iframe name="srcdoc" srcdoc="<p>inventory-srcdoc-sentinel</p>"></iframe>',
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const addr = server.address();
    assert(addr && typeof addr === "object");
    const origin = "http://127.0.0.1:" + addr.port;
    const ctx = await chromium.launchPersistentContext(
      path.join(dir, "profile"),
      {
        headless: true,
        executablePath:
          process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
        args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext],
        ignoreDefaultArgs: ["--disable-extensions"],
      },
    );
    await ctx.addInitScript(installAssetReader);
    t.after(() => ctx.close());
    t.after(() =>
      rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }),
    );
    const sw =
      ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    const workerUrl = new URL(sw.url());
    const base = workerUrl.protocol + "//" + workerUrl.host;
    const extensions = await ctx.newPage();
    await extensions.goto("chrome://extensions");
    const chromeErrors = () => extensions.evaluate(async (id) => {
      const info = await (chrome as unknown as {
        developerPrivate: {
          getExtensionInfo(id: string): Promise<{ runtimeErrors: { message: string }[] }>;
        };
      }).developerPrivate.getExtensionInfo(id);
      return info.runtimeErrors.map(({ message }) => message);
    }, workerUrl.host);
    assert.deepEqual(await chromeErrors(), []);
    const target = await ctx.newPage();
    await target.goto(origin);
    await target.evaluate(async () => {
      document.querySelector<HTMLIFrameElement>('iframe[name="blank"]')!
        .contentDocument!.body.textContent = "inventory-blank-sentinel";
      const blob = document.createElement("iframe");
      blob.src = URL.createObjectURL(new Blob(["<p>inventory-blob-sentinel</p>"], { type: "text/html" }));
      await new Promise<void>((resolve) => { blob.onload = () => resolve(); document.body.append(blob); });
    });
    const other = await ctx.newPage();
    await other.goto(origin + "/other");
    const panel = await ctx.newPage();
    await panel.goto(base + "/popup.html");
    await panel.waitForFunction(() => document.body.dataset.ready === "true");
    assert.equal(await panel.locator("#deep").getAttribute("aria-checked"), "true");
    await panel.locator("#help summary").click();
    assert.match(await panel.locator("body").innerText(), /query dəyərləri ilə/);
    assert.match(await panel.locator("body").innerText(), /token, cookie/);
    assert.match(await panel.locator("body").innerText(), /source map URL-lərinə/);
    assert.match(await panel.locator("body").innerText(), /storage açarlarını/);
    await panel.locator("#help summary").click();
    const host = "http://127.0.0.1/*";
    assert.equal(await panel.evaluate((origin) =>
      chrome.permissions.contains({ origins: [origin] }), host), false);
    // Record the user's approval in this disposable profile so no native prompt is needed.
    await extensions.evaluate(async ({ id, host }) => {
      await (chrome as unknown as {
        developerPrivate: {
          addHostPermission(id: string, host: string): Promise<void>;
        };
      }).developerPrivate.addHostPermission(id, host);
    }, { id: workerUrl.host, host });
    assert.equal(await panel.evaluate((origin) =>
      chrome.permissions.request({ origins: [origin], permissions: ["webRequest"] }), host), true);
    const sid = await panel.evaluate(async (origin) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((x) => x.url === origin + "/");
      if (!tab?.id) throw Error("missing tab");
      const res = await chrome.runtime.sendMessage({
        type: "start",
        origin,
        tab: tab.id,
        staticContent: false,
      });
      if (!res.ok) throw Error(res.error);
      return res.value.id as string;
    }, origin);
    console.log("started");

    await target.evaluate(() => {
      const el = document.createElement("aside");
      el.id = "transient";
      document.body.append(el);
      queueMicrotask(() => el.remove());
    });
    await other.evaluate(() => {
      const x = document.createElement("b");
      x.id = "other-tab-only";
      document.body.append(x);
    });
    await target.evaluate(async () => {
      await (await fetch("/style.css")).text();
      await (await fetch("/style.css")).text();
    });
    console.log("requests made");

    await target.waitForFunction(
      () =>
        performance.getEntriesByName(location.origin + "/style.css").length >=
        3,
    );
    console.log("requests observed");
    await target.bringToFront();
    // Exercise the browser API's existing failure/diagnostic path before a
    // successful user-requested snapshot in this disposable extension worker.
    await sw.evaluate(`(() => {
      const original = chrome.pageCapture.saveAsMHTML.bind(chrome.pageCapture);
      let first = true;
      chrome.pageCapture.saveAsMHTML = (details) => {
        if (first) { first = false; return Promise.reject(new Error("fixture temporary page capture failure")); }
        return original(details);
      };
    })()`);
    const read = () => panel.evaluate(async (sid) => {
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = indexedDB.open("catcher-inventory-v2");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const result = await new Promise<
        Array<{
          event: {
            kind: string;
            mode?: string;
            phase?: string;
            purpose?: string;
            hash?: string;
            nodes?: Array<{ zone: string; text?: string; attributes: { id?: string } }>;
            url?: { origin: string; path: string };
            mime?: string;
          };
        }>
      >((ok, no) => {
        const r = db
          .transaction("events")
          .objectStore("events")
          .index("session")
          .getAll(sid);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const assets = await new Promise<Array<{ hash: string; data: Blob }>>((ok, no) => {
        const r = db.transaction("assets").objectStore("assets").index("session").getAll(sid);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const mhtml = await Promise.all(assets.filter((asset) =>
        result.some((row) => row.event.kind === "asset" &&
          row.event.mime === "multipart/related" && row.event.hash === asset.hash),
      ).map(async (asset) => (await window.catcherAssetBlob(db, asset as import("../../src/core/protocol").Asset)).text()));
      db.close();
      return { rows: result, mhtml };
    }, sid);
    const snapshot = async () => {
      const response = await panel.evaluate(
        (session) => chrome.runtime.sendMessage({ type: "snapshot", session }), sid,
      );
      assert.equal(response.ok, true, response.error);
    };
    await snapshot();
    let result = await read();
    assert.equal(result.mhtml.length, 0, "The injected browser failure must not manufacture an archive");
    const failed = await panel.evaluate(() => chrome.runtime.sendMessage({ type: "state" }));
    assert.equal(failed.value?.active?.losses["mhtml-error"], 1, "Capture failure must remain visible in session losses");
    // Browser pageCapture can reject one snapshot. A later manual Snapshot is
    // the supported retry; bound retries and still require exact archive text.
    for (let attempt = 0; attempt < 3 && !result.mhtml.length; attempt++) {
      await target.bringToFront();
      await snapshot();
      result = await read();
    }
    for (const sentinel of ["inventory-blank-sentinel", "inventory-srcdoc-sentinel", "inventory-blob-sentinel"])
      assert(result.rows.some((row) => row.event.kind === "dom" && row.event.mode === "snapshot" &&
        row.event.nodes?.some((n) => n.text === sentinel)), "Inventory mode missing inherited DOM: " + sentinel);
    await target.evaluate(async () => {
      document.querySelectorAll("iframe").forEach((frame) => frame.remove());
      const frame = document.createElement("iframe");
      frame.sandbox.add("allow-scripts");
      frame.src = "/sandbox-frame";
      await new Promise<void>((resolve) => {
        frame.onload = () => resolve();
        document.body.append(frame);
      });
    });
    await snapshot();
    const opaque = await read();
    assert(!opaque.rows.slice(result.rows.length).some((row) =>
      row.event.kind === "asset" && row.event.mime === "multipart/related"),
      "MHTML must exclude opaque sandbox documents even when their URL is allowed");
    assert(!JSON.stringify(opaque.rows).includes("inventory-opaque-sentinel"));
    await target.evaluate(async (port) => {
      document.querySelectorAll("iframe").forEach((frame) => frame.remove());
      const frame = document.createElement("iframe");
      frame.src = "http://localhost:" + port + "/foreign-frame";
      await new Promise<void>((resolve) => {
        frame.onload = () => resolve();
        document.body.append(frame);
      });
    }, addr.port);
    await snapshot();
    const foreign = await read();
    assert(!foreign.rows.slice(opaque.rows.length).some((row) =>
      row.event.kind === "asset" && row.event.mime === "multipart/related"),
      "MHTML must exclude documents outside the approved origins");
    assert(!JSON.stringify(foreign.rows).includes("inventory-foreign-sentinel"));
    await extensions.evaluate(async ({ id, host }) => {
      await (chrome as unknown as {
        developerPrivate: {
          addHostPermission(id: string, host: string): Promise<void>;
        };
      }).developerPrivate.addHostPermission(id, host);
    }, { id: workerUrl.host, host: "http://localhost/*" });
    assert.equal(await panel.evaluate((origin) =>
      chrome.permissions.request({ origins: [origin] }), "http://localhost/*"), true);
    const addedOrigin = "http://localhost:" + addr.port;
    const allowed = await panel.evaluate(
      ({ session, origin }) => chrome.runtime.sendMessage({ type: "allow", session, origin }),
      { session: sid, origin: addedOrigin },
    );
    assert.equal(allowed.ok, true, allowed.error);
    await target.evaluate(async (url) => {
      await fetch(url, { mode: "no-cors" });
    }, addedOrigin + "/style.css");
    const stopped = await panel.evaluate(
      (s) => chrome.runtime.sendMessage({ type: "stop", session: s }), sid,
    );
    console.log("stopped");
    assert.equal(stopped.ok, true);
    const completed = await read();
    assert(completed.rows.some((row) => row.event.kind === "network" &&
      row.event.phase === "complete" && row.event.url?.origin === addedOrigin &&
      row.event.url.path === "/style.css"),
      "Newly approved origins must update the active session's webRequest filters");
    const rows = completed.rows;
    console.log("rows read", rows.length);

    console.log("checks", {
      template: rows.some((r) =>
        r.event.nodes?.some((n) => n.zone === "template"),
      ),
      transient: rows.some((r) =>
        r.event.nodes?.some((n) => n.attributes.id === "transient"),
      ),
      otherTab: JSON.stringify(rows).includes("other-tab-only"),
      resources: rows.filter(
        (r) =>
          r.event.kind === "resource" && r.event.url?.path === "/style.css",
      ).length,
      network: rows.some((r) => r.event.kind === "network"),
      removal: rows.some((r) => r.event.mode === "remove"),
    });
    assert(rows.some((r) => r.event.nodes?.some((n) => n.zone === "template")));
    assert(
      rows.some((r) =>
        r.event.nodes?.some((n) => n.attributes.id === "transient"),
      ),
    );
    assert(!JSON.stringify(rows).includes("other-tab-only"));
    assert(
      rows.filter(
        (r) =>
          r.event.kind === "resource" && r.event.url?.path === "/style.css",
      ).length >= 3,
      JSON.stringify({
        losses: stopped.value?.losses,
        resourceRows: rows.filter((r) => r.event.kind === "resource"),
      }),
    );
    assert(rows.some((r) =>
      r.event.kind === "network" && r.event.phase === "complete" &&
      r.event.url?.path === "/style.css",
    ));
    assert(rows.some((r) => r.event.mode === "remove"));
    assert(result.mhtml.some((text) => text.includes("inventory-blank-sentinel")),
      JSON.stringify({ losses: stopped.value?.losses,
        diagnostics: rows.filter((row) => row.event.kind === "diagnostic") }));
    assert(result.mhtml.some((text) => text.includes("inventory-srcdoc-sentinel")));
    assert.deepEqual(await chromeErrors(), []);
  },
);
