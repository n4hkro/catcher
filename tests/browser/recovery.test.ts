import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

test("real worker termination preserves intent/chunk prefixes, final commits and quota-abort atomicity", { timeout: 90_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-recovery-")), ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  manifest.background = { service_worker: "recovery.js" };
  await writeFile(mf, JSON.stringify(manifest));
  const { build } = createRequire(import.meta.url)("esbuild") as { build(options: object): Promise<unknown> };
  await build({ stdin: { contents: `
    import { startSession, createAssetWriter, recoverWrites, database, assetChunks } from "./src/storage/database";
    let session, writer;
    chrome.runtime.onMessage.addListener((message, _sender, reply) => {
      (async () => {
        const db = await database();
        if (message.op === "start") {
          session = await startSession(42, "https://recovery.test", false, true);
          writer = await createAssetWriter(session.id, session.origin, "application/octet-stream", 42);
          return { session: session.id, intent: writer.id };
        }
        if (message.op === "append") {
          await writer.append(new Uint8Array(message.bytes)); return writer.bytes;
        }
        if (message.op === "writer") {
          session = await db.get("sessions", message.session);
          writer = await createAssetWriter(session.id, session.origin + "/" + message.label, "application/octet-stream", 42);
          return writer.id;
        }
        if (message.op === "abort") {
          const original = IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add = function (...args) {
            const result = original.apply(this, args);
            if (this.name === "chunks") this.transaction.abort();
            return result;
          };
          try { await writer.append(new Uint8Array([99])); } catch { return "aborted"; }
          finally { IDBObjectStore.prototype.add = original; }
          throw Error("injection failed");
        }
        if (message.op === "finish") return writer.finish();
        if (message.op === "recover") return recoverWrites(message.session);
        if (message.op === "read") {
          const assets = await db.getAllFromIndex("assets", "session", message.session);
          const contents = [];
          for (const asset of assets) { const bytes = []; for await (const chunk of assetChunks(asset)) bytes.push(...chunk); contents.push({ ...asset, data: undefined, read: bytes }); }
          return { assets: contents, session: await db.get("sessions", message.session), journal: await db.getAllFromIndex("journal", "session", message.session) };
        }
      })().then(value => reply({ ok: true, value }), error => reply({ ok: false, error: String(error) }));
      return true;
    });`, resolveDir: process.cwd(), sourcefile: "recovery-fixture.ts" }, outfile: path.join(ext, "recovery.js"), bundle: true, platform: "browser" });
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"],
  });
  t.after(async () => { await ctx.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const base = new URL(sw.url()).origin, page = await ctx.newPage();
  // A blank extension page avoids running product UI code against the fixture RPC.
  await writeFile(path.join(ext, "recovery.html"), "<!doctype html><title>Recovery fixture</title>");
  await page.goto(base === "null" ? sw.url().replace(/[^/]+$/, "recovery.html") : base + "/recovery.html");
  const cdp = await ctx.newCDPSession(page);
  let version = "";
  cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    for (const item of versions) if (item.scriptURL === sw.url()) version = item.versionId;
  });
  await cdp.send("ServiceWorker.enable");
  const rpc = async (message: object) => {
    const r = await page.evaluate((message) => chrome.runtime.sendMessage(message), message);
    assert(r.ok, r.error); return r.value;
  };
  const started = await rpc({ op: "start" });
  assert(version, "service worker version is observable");
  await rpc({ op: "append", bytes: [1, 2, 3, 4] });
  assert.equal(await rpc({ op: "abort" }), "aborted");
  assert.equal((await rpc({ op: "read", session: started.session })).journal[0].bytes, 4);
  await cdp.send("ServiceWorker.stopWorker", { versionId: version });
  assert.equal(await rpc({ op: "recover", session: started.session }), 1);
  const recovered = await rpc({ op: "read", session: started.session });
  assert.deepEqual(recovered.assets[0].read, [1, 2, 3, 4]);
  assert.equal(recovered.assets[0].hash, createHash("sha256").update(new Uint8Array([1, 2, 3, 4])).digest("hex"));
  assert.equal(recovered.assets[0].complete, false); assert.equal(recovered.journal.length, 0);
  await cdp.send("ServiceWorker.stopWorker", { versionId: version });
  assert.equal(await rpc({ op: "recover", session: started.session }), 0);
  assert.equal((await rpc({ op: "read", session: started.session })).session.count, 1);
  await rpc({ op: "writer", session: started.session, label: "intent-only" });
  await cdp.send("ServiceWorker.stopWorker", { versionId: version });
  assert.equal(await rpc({ op: "recover", session: started.session }), 1);
  const empty = (await rpc({ op: "read", session: started.session })).assets.find((asset: { bytes: number }) => asset.bytes === 0);
  assert.equal(empty.complete, false);
  await rpc({ op: "writer", session: started.session, label: "finished" });
  await rpc({ op: "append", bytes: [5, 6, 7] });
  const finalized = await rpc({ op: "finish" });
  await cdp.send("ServiceWorker.stopWorker", { versionId: version });
  assert.equal(await rpc({ op: "recover", session: started.session }), 0);
  const complete = (await rpc({ op: "read", session: started.session })).assets.find((asset: { hash: string }) => asset.hash === finalized);
  assert.equal(complete.complete, true); assert.deepEqual(complete.read, [5, 6, 7]);
});
