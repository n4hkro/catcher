import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test(
  "unpacked MV3 observes only the selected tab, persists changes and drains typed records",
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), "site-inventory-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ext = path.join(dir, "extension");
    await cp(".output/chrome-mv3", ext, { recursive: true });
    const mf = path.join(ext, "manifest.json"),
      m = JSON.parse(await readFile(mf, "utf8"));
    assert.deepEqual(m.host_permissions ?? [], []);
    assert.equal(m.content_scripts, undefined);
    // Pre-grant only the disposable fixture host in this test installation.
    await writeFile(
      mf,
      JSON.stringify({ ...m, host_permissions: ["http://127.0.0.1/*"] }),
    );
    const server = createServer((req, res) => {
      res.setHeader(
        "Content-Type",
        req.url === "/style.css" ? "text/css" : "text/html",
      );
      res.end(
        req.url === "/style.css"
          ? "p{color:red}"
          : '<!doctype html><title>Fixture</title><link rel="stylesheet" href="/style.css"><template><p>Declared</p></template><main><p>Visible</p></main>',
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
        args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
        ignoreDefaultArgs: ["--disable-extensions"],
      },
    );
    t.after(() => ctx.close());
    const sw =
      ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    const workerUrl = new URL(sw.url());
    const base = workerUrl.protocol + "//" + workerUrl.host;
    const target = await ctx.newPage();
    await target.goto(origin);
    const other = await ctx.newPage();
    await other.goto(origin + "/other");
    const panel = await ctx.newPage();
    await panel.goto(base + "/popup.html");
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

    await target.waitForFunction(
      () =>
        performance.getEntriesByName(location.origin + "/style.css").length >=
        3,
    );
    const stopped = await panel.evaluate(
      (s) => chrome.runtime.sendMessage({ type: "stop", session: s }),
      sid,
    );
    assert.equal(stopped.ok, true);
    const rows = await panel.evaluate(async (sid) => {
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = indexedDB.open("raw-capture-inventory-v2");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const result = await new Promise<
        Array<{
          event: {
            kind: string;
            mode?: string;
            nodes?: Array<{ zone: string; attributes: { id?: string } }>;
            url?: { path: string };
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
      db.close();
      return result;
    }, sid);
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
    assert(rows.some((r) => r.event.kind === "network"));
    assert(rows.some((r) => r.event.mode === "remove"));
  },
);
