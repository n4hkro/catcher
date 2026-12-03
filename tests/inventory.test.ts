import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import * as v from "valibot";
import {
  active,
  assets,
  eraseSession,
  finishSession,
  records,
  saveAsset,
  startSession,
  writeBatch,
} from "../src/storage/database";
import {
  endpoint,
  permissionPattern,
  staticExtension,
  representationExtension,
} from "../src/core/urls";
import { contentMessage, type SourceContext } from "../src/core/protocol";
import { inspect } from "../cli/assets";
import { summarize } from "../cli/analyze";
import { exportTo } from "../src/export/archive";
import {
  ZipReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  TextWriter,
} from "@zip.js/zip.js";
import { WARCParser } from "warcio";

test("origin, query and record boundaries", () => {
  assert.equal(
    representationExtension(
      "https://test.invalid/api/result",
      "application/json",
    ),
    "json",
  );
  assert.equal(
    representationExtension("https://test.invalid/live.m3u8", "application/octet-stream"),
    "m3u8",
  );
  assert.equal(
    representationExtension("https://test.invalid/scene.glb", "model/gltf-binary"),
    "glb",
  );
  assert.equal(
    representationExtension("https://test.invalid/feed", "application/rss+xml"),
    "rss",
  );
  assert.equal(
    permissionPattern("http://localhost:3000"),
    "http://localhost/*",
  );
  assert.deepEqual(endpoint("https://example.org/a/123456789?q=private"), {
    origin: "https://example.org",
    path: "/a/{id}",
    queryKeys: ["q"],
    hashRoute: null,
  });
  assert.equal(
    staticExtension("https://test.invalid/api/result", "text/javascript"),
    null,
  );
  assert.equal(
    v.safeParse(contentMessage, { type: "hello", unknown: true }).success,
    false,
  );
});
test("atomic sessions, acknowledgements, quota-independent content identity and streamed archive", async () => {
  const s = await startSession(7, "https://test.invalid", true);
  await assert.rejects(startSession(8, s.origin, true));
  const ctx: SourceContext = {
    source: "document",
    frame: 0,
    document: "d",
    page: null,
  };
  const b = {
    session: s.id,
    producer: "p",
    sequence: 0,
    items: [
      {
        at: 1,
        event: { kind: "diagnostic" as const, code: "test-loss", count: 1 },
      },
    ],
  };
  await Promise.all([writeBatch(b, ctx), writeBatch(b, ctx)]);
  await saveAsset(
    s.id,
    s.origin + "/a.js",
    "text/javascript",
    new Uint8Array([65]),
    7,
  );
  await saveAsset(
    s.id,
    s.origin + "/b.js",
    "text/javascript",
    new Uint8Array([65]),
    7,
  );
  const ended = await finishSession(s.id);
  assert.equal(ended.count, 3);
  assert.equal(ended.losses["test-loss"], 1);
  assert.equal(ended.assetCount, 1);
  assert.equal(await writeBatch(b, ctx), "closed");
  assert.equal(await active(), undefined);
  const out = new Response(jsonBody());
  function jsonBody() {
    const t = new TransformStream<Uint8Array, Uint8Array>();
    void exportTo(ended, "zip", t.writable);
    return t.readable;
  }
  const reader = new ZipReader(
    new Uint8ArrayReader(new Uint8Array(await out.arrayBuffer())),
  );
  const entries = await reader.getEntries();
  const manifest = entries.find((x) => x.filename === "inventory.json");
  const network = entries.find((x) => x.filename === "network.har");
  const warc = entries.find((x) => x.filename === "archive.warc");
  assert(manifest && !manifest.directory);
  assert(network && !network.directory);
  assert(warc && !warc.directory);
  const har = JSON.parse(await network.getData(new TextWriter()));
  assert.equal(har.log.version, "1.2");
  const warcBytes = await warc.getData(new Uint8ArrayWriter());
  const warcRecords = [];
  for await (const record of WARCParser.iterRecords(
    new Blob([warcBytes]).stream(),
  ))
    warcRecords.push(record);
  assert.deepEqual(
    warcRecords.map((record) => record.warcType),
    ["warcinfo", "resource", "resource"],
  );
  assert.equal(
    warcRecords[1]?.warcHeader("WARC-Target-URI"),
    "https://test.invalid/a.js",
  );
  const doc = JSON.parse(await manifest.getData(new TextWriter()));
  assert.equal(doc.records.length, 3);
  assert.equal(doc.assets.length, 1);
  await reader.close();
  await eraseSession(s.id);
  for await (const _ of records(s.id)) assert.fail();
  for await (const _ of assets(s.id)) assert.fail();
});
test("offline parser identifies declarations without running imported code", async () => {
  const r = (await inspect(
    Buffer.from('import x from "./a.js";export const y=x;'),
    "js",
  )) as { imports: { specifier: string }[]; exports: string[] };
  assert.equal(r.imports[0]?.specifier, "./a.js");
  assert.deepEqual(r.exports, ["y"]);
  const candidate = (await inspect(
    Buffer.from('fetch("/api/items");'),
    "js",
  )) as { endpointCandidates: Array<{ value: string }> };
  assert(candidate.endpointCandidates.some((c) => c.value === "/api/items"));
  const t = (await inspect(Buffer.from('a,b\n1,"two, words"'), "csv")) as {
    rows: number;
  };
  assert.equal(t.rows, 1);
  const legacy = summarize({
    records: [
      {
        id: 3,
        data: {
          kind: "dom-snapshot",
          dom: { nodes: [{ tag: "button", label: "Apply" }] },
        },
      },
    ],
  });
  assert.equal(legacy.controls.length, 1);
});
