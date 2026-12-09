import { installAssetReader } from "./asset-reader";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import type { Evidence } from "../../src/core/protocol";
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter, TextWriter } from "@zip.js/zip.js";
import { WARCParser } from "warcio";

test(
  "MV3 deep capture records real API versions, binary, redirects, closed shadow content, storage and named live messages",
  { timeout: 90000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), "catcher-deep-"));
    const ext = path.join(dir, "extension");
    await cp(".output/chrome-mv3", ext, { recursive: true });
    const manifestPath = path.join(ext, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    await writeFile(
      manifestPath,
      JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*"] }),
    );
    let preloadedRequests = 0;
    let cacheRequests = 0;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://fixture");
      res.setHeader("Access-Control-Allow-Origin", "*");
      if (url.pathname === "/preloaded.png") {
        preloadedRequests++;
        res.setHeader("Content-Type", "image/png");
        res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/3sAAAAASUVORK5CYII=", "base64"));
        return;
      }
      if (url.pathname.startsWith("/cached/")) { cacheRequests++; res.end("unexpected-refetch"); return; }
      if (url.pathname === "/worker.js") {
        res.setHeader("Content-Type", "application/javascript");
        res.end('self.workerRuntimeState={value:"worker-runtime-fixture"};self.onmessage=async()=>{const result=await(await fetch("/api?v=worker")).text();await new Promise(resolve=>setTimeout(resolve,50));const url=URL.createObjectURL(new Blob([new Uint8Array([7,0,255,17])]));URL.revokeObjectURL(url);postMessage(result)}');
        return;
      }
      if (url.pathname === "/api") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Encoding", "gzip");
        res.end(
          gzipSync(JSON.stringify({ version: url.searchParams.get("v") })),
        );
        return;
      }
      if (url.pathname === "/echo") {
        const chunks = [];
        for await (const part of req) chunks.push(part);
        res.setHeader("Content-Type", "application/json");
        res.end(Buffer.concat(chunks));
        return;
      }
      if (url.pathname === "/binary") {
        res.setHeader("Content-Type", "application/octet-stream");
        res.end(Buffer.from([0, 255, 128, 10]));
        return;
      }
      if (url.pathname === "/redirect") {
        res.writeHead(302, { Location: "/api?v=redirect" });
        res.end();
        return;
      }
      if (url.pathname === "/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
        });
        res.write("event: named-update\nid: live-42\ndata: live-data\n\n");
        return;
      }
      if (url.pathname === "/fetch-stream") {
        res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
        res.write('{"stream":"first"}\n');
        setTimeout(() => { if (!res.destroyed) res.write('{"stream":"ikinci-ə"}\n'); }, 30);
        return;
      }
      if (url.pathname === "/mapped.js") {
        res.setHeader("Content-Type", "application/javascript");
        res.end('window.mappedFixture=true;\n//# sourceMappingURL=mapped.js.map');
        return;
      }
      if (url.pathname === "/mapped.js.map") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ version: 3, sources: ["src/original.ts"],
          sourcesContent: ['export const sourceMapFixture = "original-source-fixture";'], names: [], mappings: "" }));
        return;
      }
      if (url.pathname === "/forbidden") {
        res.end("forbidden-network-body-sentinel");
        return;
      }
      if (url.pathname === "/foreign-frame") {
        res.setHeader("Content-Type", "text/html");
        res.end("<p>forbidden-frame-string-sentinel</p>");
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Set-Cookie", "deep-fixture-cookie=cookie-value; Path=/; HttpOnly; SameSite=Lax");
      res.end(
        '<!doctype html><title>Deep fixture</title><style>p{color:teal}</style><img src="/preloaded.png"><p>full-page-text-fixture</p><main id="closed"></main><section id="late"></section><script>document.getElementById("closed").attachShadow({mode:"closed"}).innerHTML="<b>closed-shadow-fixture</b>";localStorage.setItem("deep-fixture","stored-value-fixture");console.log("console-fixture");</script>',
      );
    });
    const connections = new Set<import("node:net").Socket>();
    server.on("connection", (socket) => {
      connections.add(socket);
      socket.on("close", () => connections.delete(socket));
    });
    server.on("upgrade", (req, socket) => {
      const accept = createHash("sha1")
        .update(
          req.headers["sec-websocket-key"] +
            "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
        )
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
          accept +
          "\r\n\r\n",
      );
      socket.on("data", () => {
        socket.write(Buffer.from([0x81, 7, ...Buffer.from("ws-data")]));
      });
      socket.on("error", () => {});
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(() => {
      for (const socket of connections) socket.destroy();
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
    const page = await ctx.newPage();
    page.on("console", (message) => { if (message.text().startsWith("deep-page:")) console.log(message.text()); });
    await page.goto(origin);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const nested = await root.getDirectoryHandle("catcher-fixture", { create: true });
      await nested.getDirectoryHandle("empty", { create: true });
      const handle = await nested.getFileHandle("database.sqlite", { create: true });
      const writer = await handle.createWritable();
      await writer.write(new Uint8Array([0, 255, 128, 9]));
      await writer.close();
      const big = await nested.getFileHandle("large.bin", { create: true });
      const bigWriter = await big.createWritable();
      await bigWriter.write(new Uint8Array(1024 * 1024 + 1));
      await bigWriter.close();
    });
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("deep-fixture-data", 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore("records", { keyPath: "id" });
          store.createIndex("name", "name", { unique: true });
          request.result.createObjectStore("empty");
          request.result.createObjectStore("sparse");
          request.result.createObjectStore("zzdense");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(["records", "sparse", "zzdense"], "readwrite");
        const value: Record<string, unknown> = { id: 1, name: "idb-record-fixture",
          date: new Date("2026-12-03T00:00:00Z"), bytes: new Uint8Array([0, 255, 128]),
          blob: new Blob([new Uint8Array([9, 0, 255])], { type: "application/octet-stream" }),
          bigint: 9007199254740993n, map: new Map([["key", "map-value"]]), set: new Set([1, 2]) };
        value.self = value;
        tx.objectStore("records").put(value);
        const sparse = new Array(100_000);
        sparse[1] = undefined;
        sparse[2] = "sparse-fixture";
        tx.objectStore("sparse").put(sparse, "holes");
        tx.objectStore("zzdense").put(["dense-fixture", ...new Array(50_000).fill(0)], "values");
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
      });
      db.close();
      const cache = await caches.open("deep-fixture-cache");
      for (let i = 0; i < 105; i++)
        await cache.put("/cached/" + i, new Response(new Uint8Array([i, 0, 255]), {
          headers: { "Content-Type": "application/octet-stream" },
        }));
    });
    const panel = await ctx.newPage();
    await panel.goto(
      workerUrl.protocol + "//" + workerUrl.host + "/popup.html",
    );
    const session = await panel.evaluate(async (origin) => {
      const tab = (await chrome.tabs.query({})).find(
        (t) => t.url === origin + "/",
      );
      const r = await chrome.runtime.sendMessage({
        type: "start",
        origin,
        tab: tab!.id,
        staticContent: false,
        deepCapture: true,
      });
      if (!r.ok) throw Error(r.error);
      return r.value.id as string;
    }, origin);
    // The first renderer snapshot recovers the already loaded image; it must
    // not refetch it or manufacture an historical HTTP exchange.
    console.log("deep-stage: snapshot-initial", Date.now());
    const initialSnapshot = await panel.evaluate(
      (session) => chrome.runtime.sendMessage({ type: "snapshot", session }), session,
    );
    assert.equal(initialSnapshot.ok, true, initialSnapshot.error);
    assert.equal(preloadedRequests, 1);
    assert.equal(cacheRequests, 0);
    const bucketSupport = await page.evaluate(async () => {
      const manager = (navigator as Navigator & { storageBuckets?: { open(name: string): Promise<{ caches: CacheStorage }> } }).storageBuckets;
      if (!manager) return false;
      const bucket = await manager.open("catcher-bucket-fixture");
      const cache = await bucket.caches.open("catcher-named-bucket-cache");
      await cache.put(location.origin + "/bucket-cached", new Response(new Uint8Array([31, 0, 255]), {
        headers: { "Content-Type": "application/octet-stream" },
      }));
      return true;
    });
    console.log("deep-stage: reload", Date.now());
    await page.reload();
    assert.equal(
      (
        await panel.evaluate(
          (session) =>
            chrome.runtime.sendMessage({ type: "snapshot", session }),
          session,
        )
      ).ok,
      true,
    );
    console.log("deep-stage: traffic", Date.now());
    await page.evaluate(async (origin) => {
      const canvas = document.createElement("canvas");
      canvas.width = 16; canvas.height = 16;
      canvas.getContext("2d")!.fillRect(0, 0, 8, 8);
      document.body.append(canvas);
      const binary = document.createElement("a");
      binary.download = "generated.bin";
      binary.href = URL.createObjectURL(new Blob([new Uint8Array([0, 255, 127, 128])]));
      document.body.append(binary);
      const data = document.createElement("a");
      data.href = "data:text/plain,generated-data-fixture";
      document.body.append(data);
      const script = document.createElement("script");
      script.src = "/mapped.js";
      await new Promise<void>((resolve, reject) => { script.onload = () => resolve(); script.onerror = () => reject(Error("mapped script failed")); document.body.append(script); });
      // The map can already be an HTTP asset before declaration recovery.
      // Duplicate site paths must still produce the original source files.
      await (await fetch("/mapped.js.map")).text();
      console.log("deep-page:", "fetch-stream");
      const streamResponse = await fetch("/fetch-stream");
      const streamReader = streamResponse.body!.getReader();
      const decoder = new TextDecoder();
      let observed = "";
      while (!observed.includes("ikinci-ə")) observed += decoder.decode((await streamReader.read()).value, { stream: true });
      (window as Window & { fixtureStream?: unknown }).fixtureStream = streamReader;
      await (await fetch("/api?v=one")).text();
      await (await fetch("/api?v=two")).text();
      await (
        await fetch("/echo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: '{"echo":"body"}',
        })
      ).text();
      await (await fetch("/binary")).arrayBuffer();
      console.log("deep-page:", "wasm");
      await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
      await (await fetch("/redirect")).text();
      console.log("deep-page:", "worker");
      await new Promise<void>((resolve, reject) => {
        const worker = new Worker("/worker.js");
        worker.onerror = () => reject(Error("dedicated worker failed"));
        worker.onmessage = () => { (window as Window & { fixtureWorker?: Worker }).fixtureWorker = worker; resolve(); };
        worker.postMessage("start");
      });
      await (
        await fetch(origin.replace("127.0.0.1", "localhost") + "/forbidden")
      ).text();
      console.log("deep-page:", "frame");
      const frame = document.createElement("iframe");
      const loaded = new Promise<void>((resolve) => {
        frame.onload = () => resolve();
      });
      frame.src = origin.replace("127.0.0.1", "localhost") + "/foreign-frame";
      document.body.append(frame);
      await loaded;
      document
        .getElementById("late")!
        .attachShadow({ mode: "open" }).innerHTML =
        "<i>late-first</i><b>late-second</b>";
      console.log("deep-page:", "sse");
      await new Promise<void>((resolve, reject) => {
        const source = new EventSource("/events");
        source.onerror = () => reject(Error("SSE failed"));
        source.addEventListener("named-update", () => {
          source.close();
          resolve();
        });
      });
      console.log("deep-page:", "ws");
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(origin.replace("http", "ws") + "/socket");
        socket.onerror = () => reject(Error("WS failed"));
        socket.onopen = () => socket.send("outgoing-data");
        socket.onmessage = () => {
          socket.onmessage = null;
          socket.close();
          resolve();
        };
      });
    }, origin);
    await page.waitForFunction(
      () => !!document.getElementById("late")?.shadowRoot?.lastElementChild,
    );
    console.log("deep-stage: stop", Date.now());
    await page.bringToFront();
    const result = await panel.evaluate(
      (session) => chrome.runtime.sendMessage({ type: "stop", session }),
      session,
    );
    assert.equal(result.ok, true, result.error);
    console.log("deep-stage: readback", Date.now());
    const data = await panel.evaluate(async (session) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open("catcher-inventory-v2");
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const r = db
          .transaction("events")
          .objectStore("events")
          .index("session")
          .getAll(session);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const files = await new Promise<
        Array<{ hash: string; mime: string; data: Blob }>
      >((resolve, reject) => {
        const r = db
          .transaction("assets")
          .objectStore("assets")
          .index("session")
          .getAll(session);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const assets = [];
      for (const file of files)
        assets.push({
          hash: file.hash,
          mime: file.mime,
          bytes: [...new Uint8Array(await (await window.catcherAssetBlob(db, file as import("../../src/core/protocol").Asset)).arrayBuffer())],
          text: file.mime === "application/json" ? await (await window.catcherAssetBlob(db, file as import("../../src/core/protocol").Asset)).text() : "",
        });
      db.close();
      return { rows, assets };
    }, session);
    const rows = data.rows as Array<{ event: Evidence }>;
    assert(rows.some((r) => r.event.kind === "asset" && r.event.purpose === "runtime" &&
      data.assets.some((a) => a.hash === (r.event as { hash: string }).hash && a.text.includes("worker-runtime-fixture"))), JSON.stringify(result.value.losses));
    assert(rows.some((r) => r.event.kind === "asset" && r.event.purpose === "embedded-resource" &&
      data.assets.some((a) => a.hash === (r.event as { hash: string }).hash && a.bytes.join(",") === "7,0,255,17")), JSON.stringify(result.value.losses));
    const http = rows.map((r) => r.event).filter((e) => e.kind === "http");
    for (const version of ["one", "two", "redirect", "worker"]) {
      const e = http.find((e) => e.rawUrl.endsWith("v=" + version));
      assert(e, JSON.stringify(result.value.losses));
      const body = data.assets.find((a) => a.hash === e.responseBody);
      assert(body);
      assert.equal(body.text, JSON.stringify({ version }));
    }
    const post = http.find((e) => e.method === "POST");
    assert(post?.requestBody);
    const partial = http.find((e) => e.rawUrl.endsWith("/fetch-stream"));
    assert(partial?.responseBody, JSON.stringify(result.value.losses));
    assert.equal(partial.responseBodyState, "partial");
    assert.equal(Buffer.from(data.assets.find((a) => a.hash === partial.responseBody)!.bytes).toString(),
      '{"stream":"first"}\n{"stream":"ikinci-ə"}\n');
    const binary = http.find((e) => e.rawUrl.endsWith("/binary"));
    assert(binary?.responseBody);
    assert.deepEqual(
      data.assets.find((a) => a.hash === binary.responseBody)!.bytes,
      [0, 255, 128, 10],
    );
    assert(http.some((e) => e.status === 302));
    assert(
      rows.some(
        (r) =>
          r.event.kind === "stream" &&
          r.event.name === "named-update" &&
          r.event.eventId === "live-42" &&
          r.event.complete,
      ),
    );
    const storage = rows.map((r) => r.event).filter(
      (e): e is Extract<Evidence, { kind: "asset" }> => e.kind === "asset" && e.purpose === "storage",
    ).map((e) => JSON.parse(data.assets.find((a) => a.hash === e.hash)!.text));
    if (bucketSupport) {
      const bucketIndex = storage.find((item) => item.format === "CATCHER_STORAGE_BUCKETS_V1");
      // Chrome may expose navigator.storageBuckets while omitting the CDP
      // bucket lifecycle event for the same target. The unit fixture covers
      // routing when the event is delivered; this browser test records that
      // runtime limitation instead of claiming inventory that was not seen.
      if (bucketIndex) {
        assert(bucketIndex.buckets.length > 0, JSON.stringify(bucketIndex));
        const namedBucket = bucketIndex.buckets.find((item: { bucket: { name?: string } }) => item.bucket.name === "catcher-bucket-fixture");
        if (namedBucket) {
          const bucketCache = storage.find((item) => item.format === "CATCHER_CACHE_STATE_V1" && item.storageBucket?.name === "catcher-bucket-fixture" &&
            item.cacheEntries.some((cache: { cache: { cacheName: string } }) => cache.cache.cacheName === "catcher-named-bucket-cache"));
          assert(bucketCache, "Named bucket CacheStorage should retain its bucket identity");
          const entry = bucketCache.cacheEntries.flatMap((cache: { entries: Array<Record<string, unknown>> }) => cache.entries)
            .find((item: Record<string, unknown>) => item.requestURL === origin + "/bucket-cached");
          assert.equal(entry?.bodyState, "captured");
          assert.deepEqual(data.assets.find((asset) => asset.hash === entry!.body)!.bytes, [31, 0, 255]);
        }
      }
    }
    const opfs = storage.find((s) => s.format === "CATCHER_OPFS_STATE_V1" && s.entries.length);
    assert(opfs, JSON.stringify(result.value.losses));
    const privateFile = opfs.entries.find((e: { path: string[] }) => e.path.join("/") === "catcher-fixture/database.sqlite");
    assert.equal(privateFile.state, "captured");
    assert.deepEqual(data.assets.find((a) => a.hash === privateFile.body)!.bytes, [0, 255, 128, 9]);
    assert(opfs.entries.some((e: { path: string[]; state: string }) => e.path.join("/") === "catcher-fixture/empty" && e.state === "directory"));
    assert(opfs.entries.some((e: { path: string[]; state: string }) => e.path.join("/") === "catcher-fixture/large.bin" && e.state === "oversize"));
    assert.equal(opfs.complete, false);
    const generated = rows.map((r) => r.event).filter(
      (e): e is Extract<Evidence, { kind: "asset" }> => e.kind === "asset" && e.purpose === "dom",
    ).map((e) => JSON.parse(data.assets.find((a) => a.hash === e.hash)!.text))
      .find((s) => s.format === "CATCHER_GENERATED_STATE_V1" && s.files.length >= 3);
    assert(generated, JSON.stringify(result.value.losses));
    for (const kind of ["canvas", "embedded-resource"]) assert(generated.files.some((f: { kind: string; body: string }) => f.kind === kind && f.body));
    assert(generated.files.some((f: { body: string }) => data.assets.find((a) => a.hash === f.body)?.bytes.join(",") === "0,255,127,128"));
    assert(generated.files.some((f: { body: string }) => Buffer.from(data.assets.find((a) => a.hash === f.body)?.bytes ?? []).toString() === "generated-data-fixture"), JSON.stringify(generated));
    const originalMapCaptured = rows.some((r) => r.event.kind === "asset" && r.event.purpose === "source-map" &&
      data.assets.some((a) => a.hash === (r.event as { hash: string }).hash && a.text.includes("original-source-fixture")));
    assert(originalMapCaptured, JSON.stringify(rows.filter((r) => r.event.kind === "diagnostic" || r.event.kind === "asset" && r.event.purpose === "source-map")));
    const pageState = storage.find((s) => s.format === "CATCHER_PAGE_STATE_V1" && s.records === 3);
    assert(pageState, JSON.stringify(result.value.losses));
    const database = pageState.databases.find((d: { name: string }) => d.name === "deep-fixture-data");
    const store = database.stores.find((s: { name: string }) => s.name === "records");
    assert.equal(store.count, 1);
    assert.equal(store.complete, true);
    assert.equal(store.indexes[0].unique, true);
    const sparseStore = database.stores.find((s: { name: string }) => s.name === "sparse");
    const sparseRecord = sparseStore.records[0];
    assert.equal(sparseRecord.value.$type, "Array");
    assert.equal(sparseRecord.value.length, 100_000);
    assert.deepEqual(sparseRecord.value.entries.slice(0, 3),
      [{ $type: "Hole" }, { $type: "Undefined" }, "sparse-fixture"]);
    assert(sparseRecord.value.entries.length < 20_000, "Sparse array must respect the snapshot budget in Chromium");
    assert.equal(sparseRecord.complete, false);
    assert.equal(sparseStore.complete, false);
    assert.equal(pageState.complete, false);
    assert(JSON.stringify(sparseRecord.value).includes("array-budget"));
    const denseStore = database.stores.find((s: { name: string }) => s.name === "zzdense");
    const denseRecord = denseStore.records[0];
    assert.equal(denseRecord.value.$type, "Array");
    assert.equal(denseRecord.value.length, 50_001);
    assert.deepEqual(denseRecord.value.entries.slice(0, 3), ["dense-fixture", 0, 0]);
    assert(denseRecord.value.entries.length < 20_000, "Dense array must stop when Chromium's remaining value budget is too small");
    assert(JSON.stringify(denseRecord.value).length < 1024 * 1024);
    assert.equal(denseRecord.complete, false);
    assert.equal(denseStore.complete, false);
    const encoded = JSON.stringify(store.records[0].value);
    for (const expected of ["idb-record-fixture", "9007199254740993", '"$type":"Date"', '"$type":"Map"', '"$ref":0', '"base64":"AP+A"', '"base64":"CQD/"'])
      assert(encoded.includes(expected), expected + " missing from " + encoded);
    const cacheState = storage.find((s) => s.format === "CATCHER_CACHE_STATE_V1" && s.cacheEntries.some((c: { count: number }) => c.count === 105));
    assert(cacheState, JSON.stringify(result.value.losses));
    const cache = cacheState.cacheEntries.find((c: { count: number }) => c.count === 105);
    assert.equal(cache.entries.length, 105);
    assert.equal(cache.complete, true);
    for (const entry of cache.entries) {
      assert.equal(entry.bodyState, "captured");
      const i = Number(new URL(entry.requestURL).pathname.split("/").pop());
      assert.deepEqual(data.assets.find((a) => a.hash === entry.body)!.bytes, [i, 0, 255]);
    }
    assert.equal(cacheRequests, 0);
    assert(storage.some((s) => s.format === "CATCHER_COOKIE_STATE_V1" && s.cookies.some(
      (cookie: { name: string; value: string; httpOnly: boolean }) => cookie.name === "deep-fixture-cookie" && cookie.value === "cookie-value" && cookie.httpOnly,
    )));
    assert(rows.some((r) => r.event.kind === "asset" && r.event.purpose === "script" && r.event.mime === "application/wasm" &&
      data.assets.some((a) => a.hash === (r.event as { hash: string }).hash && a.bytes.join(",") === "0,97,115,109,1,0,0,0")));
    assert(rows.some((r) => r.event.kind === "asset" && r.event.purpose === "resource" && r.event.rawUrl?.endsWith("/preloaded.png")));
    assert(
      rows.some(
        (r) =>
          r.event.kind === "stream" &&
          r.event.transport === "websocket" &&
          r.event.direction === "sent" &&
          r.event.complete,
      ),
    );
    assert(
      rows.some(
        (r) =>
          r.event.kind === "stream" &&
          r.event.transport === "websocket" &&
          r.event.direction === "received" &&
          r.event.complete,
      ),
    );
    const snapshots = rows
      .map((r) => r.event)
      .filter(
        (e): e is Extract<Evidence, { kind: "asset" }> =>
          e.kind === "asset" && e.purpose === "dom",
      );
    const snapshotText = snapshots
      .map((e) => data.assets.find((a) => a.hash === e.hash)?.text ?? "")
      .join("\n");
    assert(snapshotText.includes("closed-shadow-fixture"));
    assert(snapshotText.includes("full-page-text-fixture"));
    assert(!snapshotText.includes("forbidden-frame-string-sentinel"));
    assert(
      !data.assets.some((a) =>
        a.text.includes("forbidden-network-body-sentinel"),
      ),
    );
    assert(
      rows.some(
        (r) =>
          r.event.kind === "asset" &&
          r.event.purpose === "storage" &&
          data.assets.some(
            (a) =>
              a.hash === (r.event as { hash: string }).hash &&
              a.text.includes("stored-value-fixture"),
          ),
      ),
    );
    assert(
      rows.some((r) => r.event.kind === "asset" && r.event.purpose === "mhtml"),
    );
    assert(
      rows.some(
        (r) => r.event.kind === "asset" && r.event.purpose === "screenshot",
      ),
    );
    const exportPage = await ctx.newPage();
    await exportPage.goto(
      workerUrl.protocol +
        "//" +
        workerUrl.host +
        "/export.html?session=" +
        session +
        "&format=zip",
    );
    await exportPage.evaluate(() =>
      Object.defineProperty(window, "showSaveFilePicker", {
        value: undefined,
        configurable: true,
      }),
    );
    const downloadPromise = exportPage.waitForEvent("download", {
      timeout: 15000,
    });
    await exportPage.locator("#profile").selectOption("compatibility");
    await exportPage.locator("button:not(#cancel)").click();
    const download = await downloadPromise.catch(async (error) => {
      throw Error(
        String(error) +
          "\n" +
          (await exportPage.locator("#status").innerText()),
      );
    });
    console.log("deep-stage: export", Date.now());
        const saved = path.join(dir, "capture.zip");
    await download.saveAs(saved);
    const zip = new ZipReader(
      new Uint8ArrayReader(new Uint8Array(await readFile(saved))),
    );
    const entries = await zip.getEntries();
    const harFile = entries.find((e) => e.filename === "network.har");
    const coverageFile = entries.find((e) => e.filename === "coverage.json");
    assert(
      harFile && !harFile.directory && coverageFile && !coverageFile.directory,
    );
    const har = JSON.parse(await harFile.getData(new TextWriter()));
    const streamEntry = har.log.entries.find((e: { request: { url: string } }) => e.request.url.endsWith("/fetch-stream"));
    assert.equal(streamEntry._rawCapture.responseBodyState, "partial");
    assert.equal(Buffer.from(streamEntry.response.content.text, "base64").toString(), '{"stream":"first"}\n{"stream":"ikinci-ə"}\n');
    assert(
      har.log.entries.some(
        (e: {
          request: { url: string };
          response: { content: { text?: string } };
        }) =>
          e.request.url.endsWith("v=one") &&
          e.response.content.text === '{"version":"one"}',
      ),
    );
    const coverage = JSON.parse(await coverageFile.getData(new TextWriter()));
    assert.equal(coverage.network.exchanges, http.length);
    assert(entries.some((e) => e.filename.endsWith(".mhtml")));
    assert(entries.some((e) => e.filename.startsWith("storage/")));
    const opfsEntry = entries.find((e) => e.filename === "storage/opfs/files/" + privateFile.body);
    assert(opfsEntry && !opfsEntry.directory);
    assert.deepEqual([...(await opfsEntry.getData(new Uint8ArrayWriter()))], [0, 255, 128, 9]);
    assert(entries.some((e) => e.filename.startsWith("generated/") && e.filename.endsWith(".png")));
    assert(entries.some((e) => e.filename.startsWith("site/files/") && e.filename.endsWith(".map")));
    const originalSource = entries.find((e) => e.filename.startsWith("sources/") && e.filename.endsWith("__original.ts"));
    assert(originalSource && !originalSource.directory);
    assert.equal(await originalSource.getData(new TextWriter()), 'export const sourceMapFixture = "original-source-fixture";');
    const warcFile = entries.find((e) => e.filename === "archive.warc");
    assert(warcFile && !warcFile.directory);
    let partialWarc = false;
    const warcBytes = await warcFile.getData(new Uint8ArrayWriter());
    for await (const record of WARCParser.iterRecords([warcBytes])) {
      const body = await record.readFully(true);
      if (record.warcType !== "response" || !record.warcTargetURI?.endsWith("/fetch-stream")) continue;
      partialWarc = true;
      assert.equal(record.warcHeader("WARC-Truncated"), "unspecified");
      assert.equal(Buffer.from(body).toString(), '{"stream":"first"}\n{"stream":"ikinci-ə"}\n');
    }
    assert(partialWarc);
    const siteManifest = entries.find((e) => e.filename === "site/manifest.jsonl");
    assert(siteManifest && !siteManifest.directory);
    const site = (await siteManifest.getData(new TextWriter())).trim().split("\n").map((line) => JSON.parse(line));
    for (const version of ["one", "two"]) {
      const file = site.find((e) => e.rawUrl?.endsWith("v=" + version));
      assert(file);
      const entry = entries.find((e) => e.filename === file.file);
      assert(entry && !entry.directory);
      assert.equal(await entry.getData(new TextWriter()), JSON.stringify({ version }));
    }
    await zip.close();
    console.log("Deep capture", {
      chromium: ctx.browser()?.version(),
      exchanges: http.length,
      artifacts: data.assets.length,
      losses: result.value.losses,
    });
  },
);
