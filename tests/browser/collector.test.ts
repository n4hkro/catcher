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
        : '<!doctype html><html lang="az"><title>Nümunə</title><constructor>proto-initial</constructor><template><i></i></template><main></main><button aria-label="Məlumat"></button><input value="fixture-private-value"><section id="late-root"></section><p id="copy">Before copy</p><div id="nested"><span>Before nested copy</span></div><span id="label">Linked name</span><span id="hint">Useful description</span><button aria-label="Lower priority" aria-labelledby="label" aria-describedby="hint"></button><div role="grid" aria-rowcount="1000" aria-colcount="3"><div role="row" aria-rowindex="17"><span role="gridcell" aria-colindex="2">Cell</span></div></div></html>',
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
    const burst = document.createElement("aside");
    burst.id = "synchronous-burst";
    document.getElementById("copy")!.after(burst);
    burst.remove();
    document
      .getElementById("late-root")!
      .attachShadow({ mode: "open" }).innerHTML =
      "<i>late-first</i><b>late-second</b>";
    document.getElementById("copy")!.firstChild!.nodeValue = "Changed copy";
    document.getElementById("copy")!.id = "copy-renamed";
    document.querySelector("#nested span")!.firstChild!.nodeValue = "Changed nested copy";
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
  await t.waitFor(
    () =>
      assert(
        events.some(
          (e) =>
            e.kind === "dom" &&
            e.nodes.some(
              (n) => n.zone === "shadow" && n.text === "late-second",
            ),
        ),
      ),
    { timeout: 4000 },
  );
  const nodes = events.flatMap((e) => (e.kind === "dom" ? e.nodes : []));
  assert(nodes.some((node) => node.tag === "constructor" && node.text === "proto-initial" && node.role === null));
  assert(nodes.some((n) => n.zone === "template" && n.tag === "i"));
  assert(nodes.some((n) => n.zone === "shadow" && n.tag === "kbd"));
  assert(nodes.some((n) => n.role === "button" && n.name === "Məlumat"));
  assert(
    nodes.some(
      (n) =>
        n.role === "button" &&
        n.name === "Linked name" &&
        n.description === "Useful description",
    ),
  );
  assert(nodes.some((n) => n.text === "Changed copy"));
  assert(nodes.some((n) => n.attributes.id === "copy-renamed"));
  assert(nodes.some((n) => n.text === "Changed nested copy"));
  assert(nodes.some((n) => n.zone === "shadow" && n.text === "late-first"));
  assert(
    events.some(
      (e) =>
        e.kind === "surface" &&
        e.area === "table" &&
        e.meta.declaredRows === 1000 &&
        e.meta.observedRows === 1,
    ),
  );
  const transient = nodes.find((n) => n.attributes.id === "temporary");
  const burst = nodes.find((n) => n.attributes.id === "synchronous-burst");
  assert(burst);
  assert.equal(burst.parent, nodes.find((n) => n.tag === "body")?.id);
  assert.equal(
    burst.previous,
    nodes.find((n) => n.attributes.id === "copy")?.id,
  );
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

  await page.evaluate(() => {
    const html = document.createElement("constructor");
    html.textContent = "proto-html";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const tag of ["constructor", "toString", "__proto__"]) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      node.textContent = "proto-svg-" + tag;
      svg.append(node);
    }
    document.body.append(html, svg);
  });
  await t.waitFor(() => {
    const captured = events.flatMap((event) => event.kind === "dom" ? event.nodes : []);
    for (const text of ["proto-html", "proto-svg-constructor", "proto-svg-toString", "proto-svg-__proto__"])
      assert(captured.some((node) => node.text === text), "Collector dropped prototype-named element: " + text);
  }, { timeout: 4000 });
});
