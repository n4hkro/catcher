import { VERSION } from "../src/core/protocol";
import { open, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import path from "node:path";
import { Reader, ZipReader } from "@zip.js/zip.js";

const report = JSON.parse(await readFile(`docs/stress-${VERSION}.json`, "utf8"));
const input = await open(path.join(report.directory, "stress.zip"), "r");
class DiskReader extends Reader<undefined> {
  constructor(size: number) { super(undefined); this.size = size; }
  override async readUint8Array(index: number, length: number) {
    const buffer = Buffer.alloc(length); const result = await input.read(buffer, 0, length, index);
    assert.equal(result.bytesRead, length); return buffer;
  }
}
const zip = new ZipReader(new DiskReader((await input.stat()).size), { useWebWorkers: false });
const started = performance.now(); let assets = 0, bytes = 0, records = 0;
try {
  for await (const entry of zip.getEntriesGenerator()) {
    assert(!entry.directory); assert(!entry.filename.includes(".."));
    if (entry.filename.startsWith("assets/")) {
      const hash = createHash("sha256"); let size = 0;
      await entry.getData(new WritableStream({ write(chunk) { hash.update(chunk); size += chunk.length; } }), { checkSignature: true });
      assert.equal(hash.digest("hex"), entry.filename.slice(7)); assert.equal(size, entry.uncompressedSize);
      bytes += size; assets++;
    } else if (entry.filename === "records.jsonl") {
      let pending = ""; const decoder = new TextDecoder();
      await entry.getData(new WritableStream({ write(chunk) {
        pending += decoder.decode(chunk, { stream: true }); let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const record = JSON.parse(pending.slice(0, end)); pending = pending.slice(end + 1);
          assert(record.session && record.event); records++;
        }
      } }), { checkSignature: true });
      assert.equal(pending, "");
    }
  }
  assert.equal(assets, 10_000); assert.equal(records, 1_010_000); assert.equal(bytes, report.uniquePayloadBytes);
  report.archiveReadback = { assets, records, bytes, sha256AndCrc: "passed", durationMs: performance.now() - started };
  await writeFile(`docs/stress-${VERSION}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.archiveReadback));
} finally { await zip.close(); await input.close(); }
