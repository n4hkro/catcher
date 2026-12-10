import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter, TextWriter } from "@zip.js/zip.js";
import { WARCParser } from "warcio";

test("MV3 exports runtime cycles/lexicals/listeners, revoked Blob, real GLSL and complete redirect headers without evaluating getters", { timeout: 90000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-runtime-"));
  const ext = path.join(dir, "extension");
  await cp(".output/chrome-mv3", ext, { recursive: true });
  const mf = path.join(ext, "manifest.json"), manifest = JSON.parse(await readFile(mf, "utf8"));
  await writeFile(mf, JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*"] }));
  const server = createServer((req, res) => {
    if (req.url === "/foreign") {
      res.setHeader("Content-Type", "text/html");
      res.end('<script>window.__INITIAL_STATE__={value:"FOREIGN-RUNTIME-SENTINEL"};document.addEventListener("click",function(){return "FOREIGN-LISTENER-SENTINEL"})</script>'); return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/api", "X-Hop": "redirect", "Set-Cookie": ["hopOne=first; Path=/", "hopTwo=second; Path=/"] }); res.end(); return;
    }
    if (req.url === "/api") {
      res.writeHead(200, { "Content-Type": "application/json", "X-Hop": "final" }); res.end('{"runtimeApi":"payload"}'); return;
    }
    if (req.url === "/conditional") {
      if (req.headers["if-none-match"] === '"runtime-v1"') {
        res.writeHead(304, { ETag: '"runtime-v1"' }); res.end();
      } else {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache", ETag: '"runtime-v1"' });
        res.end('{"conditional":"cached-representation"}');
      }
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Set-Cookie", "runtimeCookie=retained; Path=/; HttpOnly; SameSite=Lax");
    res.end(`<!doctype html><title>Runtime fixture</title><button id="action">Action</button><main id="shadow"></main><canvas id="gpu"></canvas><script>
      window.getterCalls=0; window.jsonCalls=0; window.proxyCalls=0;
      const shared={text:"shared-runtime-data"};
      window.__INITIAL_STATE__={value:"runtime-global-data",a:shared,b:shared,big:9007199254740993n,map:new Map([["key","runtime-map-data"]]),set:new Set(["runtime-set-data"])};
      __INITIAL_STATE__.self=__INITIAL_STATE__;
      Object.defineProperty(__INITIAL_STATE__,"danger",{enumerable:true,get(){getterCalls++;return "getter-result"}});
      __INITIAL_STATE__.toJSON=function(){jsonCalls++;return "toJSON-result"};
      window.proxyState=new Proxy({},{ownKeys(){proxyCalls++;return []}});
      const lexicalFixture={value:"runtime-lexical-data"};
      action.addEventListener("click",function fixtureButtonHandler(){return "button-callback-data"},{passive:true});
      window.addEventListener("fixture-window",function fixtureWindowHandler(){return "window-callback-data"});
      const root=shadow.attachShadow({mode:"closed"});root.innerHTML="<button>Shadow action</button>";
      root.firstChild.addEventListener("click",function fixtureShadowHandler(){return "shadow-callback-data"});
      const blobURL=URL.createObjectURL(new Blob([new Uint8Array([0,255,40,128])],{type:"application/octet-stream"}));URL.revokeObjectURL(blobURL);
      const gl=gpu.getContext("webgl");window.hasGL=!!gl;
      if(gl){const sh=gl.createShader(gl.VERTEX_SHADER);gl.shaderSource(sh,"attribute vec4 p; void main(){gl_Position=p;} // runtime-glsl-data");gl.compileShader(sh)}
      fetch("/redirect").then(r=>r.text()).then(()=>fetch("/conditional")).then(r=>r.text())
        .then(()=>fetch("/conditional",{cache:"no-cache"})).then(r=>r.text()).then(()=>window.fixtureReady=true);
      const foreign=document.createElement("iframe");foreign.src=location.origin.replace("127.0.0.1","localhost")+"/foreign";document.body.append(foreign);
    </script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
    args: ["--headless=new", "--disable-extensions-except=" + ext, "--load-extension=" + ext, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  t.after(() => ctx.close());
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const worker = new URL(sw.url()), base = worker.protocol + "//" + worker.host;
  const page = await ctx.newPage(); await page.goto(origin);
  const panel = await ctx.newPage(); await panel.goto(base + "/popup.html");
  const session = await panel.evaluate(async (origin) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === origin + "/");
    const r = await chrome.runtime.sendMessage({ type: "start", origin, tab: tab!.id, staticContent: false, deepCapture: true });
    if (!r.ok) throw Error(r.error); return r.value.id as string;
  }, origin);
  // Drain the initial snapshot before replacing its document.
  assert.equal((await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "snapshot", session }), session)).ok, true);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { fixtureReady: boolean }).fixtureReady);
  assert.equal(await page.evaluate(() => (window as unknown as { hasGL: boolean }).hasGL), true, "Software WebGL fixture must be available");
  const stopped = await panel.evaluate((session) => chrome.runtime.sendMessage({ type: "stop", session }), session);
  assert.equal(stopped.ok, true, stopped.error);
  const counters = await page.evaluate(() => {
    const w = window as unknown as { getterCalls: number; jsonCalls: number; proxyCalls: number };
    return { getter: w.getterCalls, json: w.jsonCalls, proxy: w.proxyCalls, restored: URL.createObjectURL.toString().includes("[native code]") };
  });
  assert.deepEqual(counters, { getter: 0, json: 0, proxy: 0, restored: true });
  const output = await ctx.newPage(); await output.goto(base + "/export.html?session=" + session + "&format=zip");
  await output.evaluate(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  await output.locator("#profile").selectOption("compatibility");
  const pending = output.waitForEvent("download"); await output.locator("button:not(#cancel)").click();
  const download = await pending; const file = path.join(dir, "capture.zip"); await download.saveAs(file);
  const zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(await readFile(file))));
  const entries = await zip.getEntries();
  const text = async (name: string) => {
    const e = entries.find((e) => e.filename === name); assert(e && !e.directory, name); return e.getData(new TextWriter());
  };
  const runtime = [];
  for (const entry of entries.filter((e) => e.filename.startsWith("runtime/state/")))
    if (!entry.directory) runtime.push(JSON.parse(await entry.getData(new TextWriter())));
  const state = runtime.find((s) => s.roots.some((r: { name: string; scope: string }) => r.name === "lexicalFixture" && r.scope === "lexical"));
  assert(state, JSON.stringify(stopped.value.losses));
  assert(JSON.stringify(state).includes("runtime-global-data"));
  assert(JSON.stringify(state).includes("runtime-lexical-data"));
  for (const marker of ["9007199254740993", "runtime-map-data", "runtime-set-data", '"getter":true']) assert(JSON.stringify(state).includes(marker), marker);
  const initial = state.roots.find((r: { name: string }) => r.name === "__INITIAL_STATE__").value.$ref;
  const object = state.objects.find((o: { id: number }) => o.id === initial);
  const property = (name: string) => object.properties.find((p: { name: string }) => p.name === name).value;
  assert.equal(property("self").$ref, initial);
  assert.equal(property("a").$ref, property("b").$ref);
  let listenersText = "";
  for (const e of entries.filter((e) => e.filename.startsWith("runtime/listeners/"))) if (!e.directory) listenersText += await e.getData(new TextWriter());
  for (const marker of ["button-callback-data", "window-callback-data", "shadow-callback-data", "backendNodeId", "scriptId"]) assert(listenersText.includes(marker), marker + ": " + JSON.stringify(stopped.value.losses));
  assert(!listenersText.includes("FOREIGN-LISTENER-SENTINEL"));
  assert(!JSON.stringify(runtime).includes("FOREIGN-RUNTIME-SENTINEL"));
  let shaderText = "", revoked = false;
  for (const e of entries) {
    if (e.directory) continue;
    if (e.filename.startsWith("runtime/shaders/")) shaderText += await e.getData(new TextWriter());
    if (e.filename.startsWith("generated/")) revoked ||= [...await e.getData(new Uint8ArrayWriter())].join(",") === "0,255,40,128";
  }
  assert(shaderText.includes("runtime-glsl-data"), JSON.stringify(stopped.value.losses));
  assert(revoked, "Revoked non-DOM Blob must survive into ZIP");
  const har = JSON.parse(await text("network.har"));
  const hops = har.log.entries.filter((e: { request: { url: string } }) => [origin + "/redirect", origin + "/api"].includes(e.request.url));
  assert.equal(hops.length, 2);
  const redirect = hops.find((e: { response: { status: number } }) => e.response.status === 302);
  const final = hops.find((e: { response: { status: number } }) => e.response.status === 200);
  assert.equal(redirect.response.headers.filter((h: { name: string }) => h.name.toLowerCase() === "set-cookie").length, 2);
  assert(redirect.request.headers.some((h: { name: string; value: string }) => h.name.toLowerCase() === "cookie" && h.value.includes("runtimeCookie=retained")));
  assert.equal(final._rawCapture.requestHeadersSource, "extra-info");
  assert.equal(final._rawCapture.wireStatus, 200);
  assert(final.response.headers.some((h: { name: string; value: string }) => h.name.toLowerCase() === "x-hop" && h.value === "final"));
  const validated = har.log.entries.find((e: { request: { url: string }; _rawCapture: { wireStatus: number } }) =>
    e.request.url === origin + "/conditional" && e._rawCapture.wireStatus === 304);
  assert(validated, "HTTP 304 validation must retain its separate wire status");
  assert.equal(validated.response.status, 200);
  assert.equal(validated.response.content.text, '{"conditional":"cached-representation"}');
  assert(validated.response.headers.some((h: { name: string; value: string }) =>
    h.name.toLowerCase() === "content-type" && h.value === "application/json"),
    "HAR must retain the cached Content-Type omitted by the wire 304");
  const warcEntry = entries.find((e) => e.filename === "archive.warc"); assert(warcEntry && !warcEntry.directory);
  let cookieInWarc = false, conditionalBodies = 0;
  for await (const record of WARCParser.iterRecords([await warcEntry.getData(new Uint8ArrayWriter())])) {
    const body = await record.readFully(true);
    if (record.warcType === "request" && record.warcTargetURI === origin + "/redirect") cookieInWarc = record.httpHeaders?.headers.get("cookie")?.includes("runtimeCookie=retained") ?? false;
    if (record.warcType === "response" && record.warcTargetURI === origin + "/conditional") {
      assert.equal(record.httpHeaders?.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase(), "application/json");
      assert.equal(Buffer.from(body).toString(), '{"conditional":"cached-representation"}');
      conditionalBodies++;
    }
  }
  assert(cookieInWarc);
  assert.equal(conditionalBodies, 2);
  await zip.close();
  console.log("Runtime capture", { chromium: ctx.browser()?.version(), runtimeSnapshots: runtime.length, losses: stopped.value.losses });
});
