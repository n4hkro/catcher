import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertOfficeArchiveBudget, inspect } from "../cli/assets";
import { extractDocuments } from "../cli/extract";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { encode } from "@msgpack/msgpack";
import { encode as encodeCbor } from "cbor-x";
import ExcelJS from "exceljs";

test("offline format dispatch reads structurally different assets", async () => {
  const cases: [string, string | Uint8Array, string, unknown][] = [
    [
      "map",
      JSON.stringify({
        version: 3,
        sources: ["src/app.ts"],
        names: [],
        mappings: "AAAA",
      }),
      "sources",
      ["src/app.ts"],
    ],
    ["css", "@media screen{body{color:red}}", "properties", ["color"]],
    [
      "html",
      "<!doctype html><h1>Title</h1><template></template>",
      "templates",
      1,
    ],
    [
      "graphql",
      "query Catalog { rows }",
      "operations",
      [{ kind: "OperationDefinition", name: "Catalog" }],
    ],
    [
      "vtt",
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n",
      "cues",
      [{ start: 1, end: 2, text: "Hello" }],
    ],
    [
      "webmanifest",
      '{"name":"Demo","icons":[]}',
      "manifest",
      { name: "Demo", display: undefined, icons: 0 },
    ],
    ["msgpack", encode({ x: true }), "schema", { x: "boolean" }],
    ["arrow", tableToIPC(tableFromArrays({ n: [1, 2] })), "rows", 2],
    ["wasm", Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]), "exports", []],
  ];
  const book = new ExcelJS.Workbook();
  book.addWorksheet("One").addRow(["a", "b"]);
  cases.push([
    "xlsx",
    new Uint8Array(await book.xlsx.writeBuffer()),
    "sheets",
    [{ name: "One", rows: 1, columns: 2 }],
  ]);
  for (const [ext, bytes, field, expected] of cases) {
    const result = (await inspect(
      typeof bytes === "string" ? Buffer.from(bytes) : Buffer.from(bytes),
      ext,
    )) as Record<string, unknown>;
    assert.deepEqual(result[field], expected, ext);
  }
});

test("offline parser recovers streaming manifests, feeds and binary datasets", async () => {
  const cbor = (await inspect(
    Buffer.from(encodeCbor({ event: "update", values: [1, 2] })),
    "cbor",
  )) as { values: number; schemas: unknown[] };
  assert.equal(cbor.values, 1);
  assert.deepEqual(cbor.schemas[0], {
    event: "string",
    values: { array: 2, sample: "number" },
  });

  const hls = (await inspect(
    Buffer.from("#EXTM3U\n#EXTINF:4,\nsegment-1.ts\n"),
    "m3u8",
  )) as { segmentCount: number; segments: Array<{ uri: string }> };
  assert.equal(hls.segmentCount, 1);
  assert.equal(hls.segments[0]?.uri, "segment-1.ts");

  const dash = (await inspect(
    Buffer.from(
      '<MPD type="static" mediaPresentationDuration="PT10S" xmlns="urn:mpeg:dash:schema:mpd:2011"><Period><AdaptationSet mimeType="video/mp4"><Representation id="video" bandwidth="100" /></AdaptationSet></Period></MPD>',
    ),
    "mpd",
  )) as { duration: number; playlistCount: number };
  assert.equal(dash.duration, 10);
  assert.equal(dash.playlistCount, 1);

  const calendar = (await inspect(
    Buffer.from(
      "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:event-1\nDTSTART:20261203T100000Z\nSUMMARY:Demo\nEND:VEVENT\nEND:VCALENDAR",
    ),
    "ics",
  )) as { events: number; items: Array<{ summary: string }> };
  assert.equal(calendar.events, 1);
  assert.equal(calendar.items[0]?.summary, "Demo");

  const feed = (await inspect(
    Buffer.from(
      '<rss version="2.0"><channel><title>News</title><item><guid>1</guid><title>Entry</title><link>https://example.test/entry</link></item></channel></rss>',
    ),
    "rss",
  )) as { title: string; items: Array<{ guid: string }> };
  assert.equal(feed.title, "News");
  assert.equal(feed.items[0]?.guid, "1");

  const gltf = (await inspect(
    Buffer.from(
      JSON.stringify({
        asset: { version: "2.0" },
        scenes: [{ nodes: [0] }],
        nodes: [{ name: "Root" }],
      }),
    ),
    "gltf",
  )) as { gltf: { nodes: number; scenes: number } };
  assert.deepEqual(gltf.gltf, {
    nodes: 1,
    meshes: 0,
    materials: 0,
    textures: 0,
    animations: 0,
    skins: 0,
    scenes: 1,
  });
});

test("Office archive metadata must provide safe sizes within the expansion budget", async () => {
  async function* entries(values: Array<{ uncompressedSize: unknown; encrypted?: boolean }>) {
    yield* values;
  }
  await assertOfficeArchiveBudget(entries([
    { uncompressedSize: 0 },
    { uncompressedSize: 2 },
    { uncompressedSize: 3 },
  ]));
  for (const size of [undefined, null, false, true, "", "2", [], {}, NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(
      assertOfficeArchiveBudget(entries([{ uncompressedSize: size }])),
      /processing budget/,
    );
  await assert.rejects(
    assertOfficeArchiveBudget(entries([
      { uncompressedSize: 64 * 1024 * 1024 },
      { uncompressedSize: 1 },
    ])),
    /processing budget/,
  );
  await assert.rejects(
    assertOfficeArchiveBudget(entries([{ uncompressedSize: 0, encrypted: true }])),
    /processing budget/,
  );
  await assertOfficeArchiveBudget(entries(Array.from({ length: 2000 }, () => ({ uncompressedSize: 0 }))));
  await assert.rejects(
    assertOfficeArchiveBudget(entries(Array.from({ length: 2001 }, () => ({ uncompressedSize: 0 })))),
    /processing budget/,
  );
});

test("legacy form-file reader writes complete documents and flags missing chunks", async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), "inventory-legacy-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const meta = {
    requestId: "a",
    direction: "request",
    part: { type: "form-file", index: 0 },
  };
  const end = { ...meta, kind: "raw-body-end", chunks: 1, bytesCaptured: 2 };
  const doc = {
    format: "AVIS_RAW_CAPTURE_V1",
    records: [
      {
        frameId: 0,
        data: {
          ...meta,
          kind: "raw-body-chunk",
          index: 0,
          encoding: "base64",
          data: "SGk=",
        },
      },
      { frameId: 0, data: end },
      { frameId: 1, data: end },
    ],
  };
  await extractDocuments(doc, temp);
  const index = JSON.parse(
    await readFile(path.join(temp, "index.json"), "utf8"),
  );
  assert.equal(index.length, 2);
  assert.equal(await readFile(path.join(temp, index[0].file), "utf8"), "Hi");
  assert.equal(index[1].complete, false);
});

test("CSS analysis retains quoted family names and commas inside font names", async () => {
  const result = await inspect(Buffer.from(
    'body{font-family:"Fira Sans",\'Font, With Comma\',sans-serif}h1{font:italic 16px "Quoted Font",serif}',
  ), "css") as { fontFamilies: string[] };
  assert.deepEqual(result.fontFamilies, ["Fira Sans", "Font, With Comma", "sans-serif", "Quoted Font", "serif"]);
});

test("offline source map analysis accepts indexed maps with embedded sections", async () => {
  const result = await inspect(Buffer.from(JSON.stringify({ version: 3, sections: [
    { offset: { line: 0, column: 0 }, map: { version: 3, sources: ["one.ts"],
      sourcesContent: ["const one = 1"], names: [], mappings: "AAAA" } },
    { offset: { line: 1, column: 0 }, map: { version: 3, sources: ["two.ts"],
      sourcesContent: [null], names: [], mappings: "AAAA" } },
  ] })), "map") as { sources: string[]; embedded: boolean[]; mappedLines: number };
  assert.deepEqual(result.sources, ["one.ts", "two.ts"]);
  assert.deepEqual(result.embedded, [true, false]);
  assert.equal(result.mappedLines, 2);
});
