import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { parse } from "valibot";
import { contentMessage, type Evidence } from "../../src/core/protocol";

test("built collector observes transient DOM, accessibility, open shadows, templates and repeated resources", async (t) => {
  const server = createServer((req, res) => {
    res.setHeader(
      "Content-Type",
      req.url === "/asset.css" ? "text/css" : "text/html; charset=utf-8",
    );
    res.end(
      req.url === "/asset.css"
        ? "p { color: teal }"
        : '<!doctype html><html lang="az"><title>Nümunə</title><template><i></i></template><main></main><button aria-label="Məlumat"></button><input value="fixture-private-value"></html>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_EXECUTABLE ?? chromium.executablePath(),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const events: Evidence[] = [];
  await page.exposeFunction("fixtureSend", (raw: unknown) => {
    const msg = parse(contentMessage, raw);
    if (msg.type === "hello") return { ok: true, value: "test" };
    events.push(...msg.items.map((item) => item.event));
    return { ok: true };
  });
  await page.goto("http://127.0.0.1:" + addr.port);
  await page.evaluate(() => {
    const w = window as unknown as {
      fixtureSend: (m: unknown) => Promise<unknown>;
    };
    Object.defineProperty(chrome, "runtime", {
      value: {
        id: "fixture",
        sendMessage: w.fixtureSend,
        onMessage: { addListener() {} },
      },
    });
    document
      .querySelector("main")!
      .attachShadow({ mode: "open" })
      .append(document.createElement("kbd"));
  });
  await page.addScriptTag({
    path: ".output/chrome-mv3/content-scripts/capture.js",
  });
  await t.waitFor(() => assert(events.some((e) => e.kind === "checkpoint")), {
    timeout: 4000,
  });
  await page.evaluate(async () => {
    const el = document.createElement("aside");
    el.id = "temporary";
    document.body.append(el);
    queueMicrotask(() => el.remove());
    await fetch("/asset.css");
    await fetch("/asset.css");
  });
  await t.waitFor(
    () =>
      assert(
        events.filter(
          (e) => e.kind === "resource" && e.url.path === "/asset.css",
        ).length >= 2,
      ),
    { timeout: 4000 },
  );
  const nodes = events.flatMap((e) => (e.kind === "dom" ? e.nodes : []));
  assert(nodes.some((n) => n.zone === "template" && n.tag === "i"));
  assert(nodes.some((n) => n.zone === "shadow" && n.tag === "kbd"));
  assert(nodes.some((n) => n.role === "button" && n.name === "Məlumat"));
  const transient = nodes.find((n) => n.attributes.id === "temporary");
  assert(transient);
  assert(
    events.some(
      (e) =>
        e.kind === "dom" &&
        e.mode === "remove" &&
        e.removed.includes(transient.id),
    ),
  );
  assert(!JSON.stringify(events).includes("fixture-private-value"));
});
