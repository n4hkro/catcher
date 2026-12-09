import { VERSION } from "../src/core/protocol";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { browserProcesses } from "./process_metrics";
import { createServer } from "node:http";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const require = createRequire(import.meta.url);
const { build } = require("esbuild") as { build(options: object): Promise<unknown> };
await mkdir(".local", { recursive: true });
const dir = process.env.CATCHER_STRESS_RESUME ? path.resolve(process.env.CATCHER_STRESS_RESUME) : await mkdtemp(path.resolve(".local/stress-")), ext = path.join(dir, "extension");
await cp(".output/chrome-mv3", ext, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));
manifest.background = { service_worker: "stress-background.js" };
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));
await writeFile(path.join(ext, "stress-background.js"), 'chrome.runtime.onInstalled.addListener(() => {});');
// This fixture is bundled only into a disposable test copy, never the release.
await build({ entryPoints: ["scripts/fixtures/stress-page.ts"], outfile: path.join(ext, "stress.js"), bundle: true, format: "esm", platform: "browser" });
await writeFile(path.join(ext, "stress.html"), '<!doctype html><script type="module" src="stress.js"></script>');
const context = await chromium.launchPersistentContext(path.join(dir, "profile"), {
  headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
  acceptDownloads: true, args: ["--headless=new", "--remote-debugging-port=0", "--disable-extensions-except=" + ext, "--load-extension=" + ext], ignoreDefaultArgs: ["--disable-extensions"],
});
try {
  const processSamples: unknown[] = [];
  let sampling = false;
  const sampleTimer = setInterval(() => {
    if (sampling) return; sampling = true;
    void browserProcesses(path.join(dir, "profile")).then(async (sample) => {
      processSamples.push({ at: Date.now(), ...sample });
      await writeFile(path.join(dir, "process-samples.json"), JSON.stringify(processSamples));
    })
      .catch((error) => console.log("PROCESS SAMPLE", String(error))).finally(() => { sampling = false; });
  }, 15_000);
  context.on("close", () => clearInterval(sampleTimer));
  const management = await context.newPage(); await management.goto("chrome://extensions");
  const extensionId = await management.evaluate(async () => {
    const entries = await (chrome as unknown as { developerPrivate: { getExtensionsInfo(options: object): Promise<Array<{ id: string; name: string }>> } }).developerPrivate.getExtensionsInfo({});
    return entries.find((e) => e.name === "Catcher")?.id;
  });
  if (!extensionId) throw Error("Stress extension failed to load");
  const page = await context.newPage(); page.on("console", (m) => { if (m.text().startsWith("STRESS ")) console.log(m.text()); });
  page.on("pageerror", (error) => { console.error("STRESS ERROR", error.message); void page.evaluate((error) => {
    (globalThis as unknown as { stressFailure: string }).stressFailure = error;
  }, error.message); });
  await page.goto("chrome-extension://" + extensionId + "/stress.html");
  await page.waitForFunction(() => !!(globalThis as unknown as { stressResult: unknown }).stressResult ||
    !!(globalThis as unknown as { stressFailure: unknown }).stressFailure, { }, { timeout: 60 * 60_000 });
  const failure = await page.evaluate(() => (globalThis as unknown as { stressFailure: string }).stressFailure);
  if (failure) throw Error(failure);
  const result = await page.evaluate(() => (globalThis as unknown as { stressResult: Record<string, unknown> }).stressResult);
  assert.equal(result.assets, 10_000); assert.equal(result.events, 1_010_000); assert(Number(result.uniquePayloadBytes) >= 1024 ** 3);
  await writeFile(`docs/stress-${VERSION}.json`, JSON.stringify({ ...result, processSamples, date: new Date().toISOString(), directory: dir,
    manifest: JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")) }, null, 2));
  // Transfer the completed disk-backed File without Playwright's temporary
  // download copy (which can disappear on Windows for >1 GiB downloads).
  const token = crypto.randomUUID();
  const receiver = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "PUT, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "*");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    if (request.method === "OPTIONS") { response.end(); return; }
    if (request.url !== "/" + token || request.method !== "PUT") { response.writeHead(404); response.end(); return; }
    void pipeline(request, createWriteStream(path.join(dir, "stress.zip"))).then(() => response.end("ok"),
      () => { response.writeHead(500); response.end("write failed"); });
  });
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  const address = receiver.address(); assert(address && typeof address === "object");
  try {
    await page.evaluate(async (url) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle("stress.zip");
      const response = await fetch(url, { method: "PUT", body: await handle.getFile() });
      if (!response.ok) throw Error("Stress archive transfer failed: " + response.status);
    }, "http://127.0.0.1:" + address.port + "/" + token);
  } finally { receiver.closeAllConnections(); receiver.close(); }
  console.log("Stress archive:", path.join(dir, "stress.zip"));
} finally { await context.close(); }
