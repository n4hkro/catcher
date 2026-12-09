import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { exportVolumes, type VolumeStore } from "../src/export/multipart";
import { createAssetWriter, finishSession, startSession } from "../src/storage/database";
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from "@zip.js/zip.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assemble } from "../cli/assemble";

test("interrupted volumes resume committed parts and preserve arbitrary IDB chunk boundaries", async (t) => {
  const s = await startSession(551, "https://volumes.test", false, true);
  const writer = await createAssetWriter(s.id, s.origin, "application/octet-stream", s.tab); assert(writer);
  const data = new Uint8Array(2_300_000); for (let i = 0; i < data.length; i++) data[i] = i % 251;
  for (let at = 0; at < data.length; at += 7919) await writer.append(data.slice(at, at + 7919));
  const digest = await writer.finish(); const ended = await finishSession(s.id);
  const disk = new Map<string, Uint8Array>(); let fail = true, writes = 0;
  const store: VolumeStore = {
    async read(name) { const bytes = disk.get(name); return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]).stream() : null; },
    async write(name) { const chunks: Uint8Array[] = []; return new WritableStream({
      write(bytes) { if (name === "part-00000001.zip" && fail && ++writes > 3) throw new DOMException("disk full", "QuotaExceededError"); chunks.push(bytes.slice()); },
      close() { disk.set(name, Buffer.concat(chunks)); },
    }); },
  };
  await assert.rejects(exportVolumes(ended, store, { partBytes: 1048576 }), /disk full/);
  const first = createHash("sha256").update(disk.get("part-00000000.zip")!).digest("hex");
  fail = false;
  const result = await exportVolumes(ended, store, { partBytes: 1048576 }); assert(result.parts >= 3);
  assert.equal(createHash("sha256").update(disk.get("part-00000000.zip")!).digest("hex"), first);
  const fragments: Uint8Array[] = [];
  for (let part = 0; part < result.parts; part++) {
    const zip = new ZipReader(new Uint8ArrayReader(disk.get("part-" + String(part).padStart(8, "0") + ".zip")!));
    try { for (const entry of await zip.getEntries()) if (!entry.directory && entry.filename.startsWith("assets/" + digest + "/"))
      fragments.push(await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })); }
    finally { await zip.close(); }
  }
  assert.deepEqual(Buffer.concat(fragments), Buffer.from(data));
  const dir = await mkdtemp(path.join(tmpdir(), "catcher-volumes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, bytes] of disk) await writeFile(path.join(dir, name), bytes);
  const assembled = await assemble(dir, path.join(dir, "reconstructed"));
  assert.equal(assembled.assets, 1); assert.equal(assembled.bytes, data.length);
  assert.deepEqual(await readFile(path.join(dir, "reconstructed/assets", digest!)), Buffer.from(data));
  const broken = disk.get("part-00000000.zip")!; broken[20] = broken[20]! ^ 1;
  await assert.rejects(exportVolumes(ended, store), /integrity/);
});
