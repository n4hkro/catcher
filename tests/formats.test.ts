import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inspect } from "../cli/assets";
import { extractDocuments } from "../cli/extract";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { encode } from "@msgpack/msgpack";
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
