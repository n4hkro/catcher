import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ZipReader, Uint8ArrayReader, TextWriter, Uint8ArrayWriter } from "@zip.js/zip.js";
import { createAssetWriter, finishSession, saveAsset, startSession } from "../src/storage/database";
import { exportTo } from "../src/export/archive";
import { inventoryEntries, jsonArrayWriter } from "../cli/io";

test("compact ZIP64 keeps one copy of original bytes and a readable JSONL identity journal", async (t) => {
  const s = await startSession(23, "https://compact.test", true);
  t.after(() => finishSession(s.id));
  const bytes = new Uint8Array(300_000).fill(13);
  const hash = await saveAsset(s.id, s.origin + "/a", "application/octet-stream", bytes, s.tab);
  assert(hash); await saveAsset(s.id, s.origin + "/b", "application/octet-stream", bytes, s.tab);
  const end = await finishSession(s.id), chunks: Uint8Array[] = [];
  await exportTo(end, "zip", new WritableStream({ write(bytes) { chunks.push(bytes); } }), { profile: "compact" });
  const zip = new ZipReader(new Uint8ArrayReader(Buffer.concat(chunks)));
  try {
    const files = await zip.getEntries();
    assert.equal(files.filter((f) => f.filename.startsWith("assets/")).length, 1);
    assert(!files.some((f) => ["archive.warc", "network.har"].includes(f.filename)));
    const body = files.find((f) => f.filename === "assets/" + hash)!; assert(!body.directory);
    assert.deepEqual(await body.getData(new Uint8ArrayWriter(), { checkSignature: true }), bytes);
    const journal = files.find((f) => f.filename === "records.jsonl")!; assert(!journal.directory);
    const rows = (await journal.getData(new TextWriter())).trim().split("\n").map((s) => JSON.parse(s));
    assert.equal(rows.length, 2); assert(rows.every((r) => r.tab === 23 && r.event.hash === hash));
  } finally { await zip.close(); }
});

test("cancelled export aborts its disk sink and does not close it as a successful archive", async (t) => {
  const s = await startSession(24, "https://cancel.test", true); t.after(() => finishSession(s.id));
  const end = await finishSession(s.id), controller = new AbortController();
  let aborts = 0, closes = 0;
  await assert.rejects(exportTo(end, "zip", new WritableStream({
    write() { controller.abort(); }, abort() { aborts++; }, close() { closes++; },
  }), { profile: "compact", signal: controller.signal }));
  assert.equal(aborts, 1); assert.equal(closes, 0);
});

test("unfinalized journal prefixes remain recoverable from the exported archive", async () => {
  const s = await startSession(25, "https://interrupted.test", false, true);
  const writer = await createAssetWriter(s.id, s.origin + "/live", "application/octet-stream", s.tab);
  assert(writer); const bytes = new Uint8Array([0, 255, 17, 128]); await writer.append(bytes);
  const end = await finishSession(s.id), chunks: Uint8Array[] = [];
  await exportTo(end, "zip", new WritableStream({ write(part) { chunks.push(part); } }), { profile: "compact" });
  const zip = new ZipReader(new Uint8ArrayReader(Buffer.concat(chunks)));
  try {
    const entries = await zip.getEntries();
    const journal = entries.find((e) => e.filename === "journal.jsonl")!; assert(!journal.directory);
    const row = JSON.parse(await journal.getData(new TextWriter())); assert.equal(row.complete, false);
    const file = entries.find((e) => e.filename === row.filePath)!; assert(!file.directory);
    assert.deepEqual(await file.getData(new Uint8ArrayWriter(), { checkSignature: true }), bytes);
  } finally { await zip.close(); }
});

test("JSONL analysis is independent of total input size and writes arrays under backpressure", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-jsonl-")); t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "records.jsonl"), output = path.join(dir, "output.json");
  await writeFile(file, Array.from({ length: 5000 }, (_, i) => JSON.stringify({ id: i, tab: i % 20, event: { kind: "diagnostic" } })).join("\n"));
  const writer = jsonArrayWriter(output); let count = 0;
  for await (const row of inventoryEntries(dir, "records")) { assert.equal(row.id, count++); await writer.write(row); }
  await writer.close(); assert.equal(JSON.parse(await readFile(output, "utf8")).length, 5000);
});
