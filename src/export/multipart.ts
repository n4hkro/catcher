import { ZipWriter } from "@zip.js/zip.js";
import { createSHA256 } from "hash-wasm";
import type { Session } from "../core/protocol";
import { assetChunks, database, recordPage } from "../storage/database";
import { withSessionLock } from "../storage/session-lock";

export interface VolumeCursor { phase: "records" | "assets" | "journal" | "done"; record: number; asset: string; offset: number; journal: string }
interface Checkpoint { format: "CATCHER_VOLUMES_V1"; session: string; count: number; assetCount: number; assetBytes: number; ended: number | null;
  part: number; cursor: VolumeCursor; previous: string | null; sha256: string | null; bytes: number; }
export interface VolumeStore {
  read(name: string): Promise<ReadableStream<Uint8Array> | null>;
  write(name: string): Promise<WritableStream<Uint8Array>>;
}
const initial = (): VolumeCursor => ({ phase: "records", record: -1, asset: "", offset: 0, journal: "" });
const filename = (part: number) => "part-" + String(part).padStart(8, "0") + ".zip";
async function hash(stream: ReadableStream<Uint8Array>) {
  const digest = await createSHA256(); let bytes = 0;
  for await (const chunk of stream) { digest.update(chunk); bytes += chunk.length; }
  return { sha256: digest.digest("hex"), bytes };
}
async function* fragment(asset: Parameters<typeof assetChunks>[0], offset: number, length: number) {
  let at = 0, left = length;
  // Append calls can commit short chunks. Offsets refer to original bytes,
  // never to an assumed fixed chunk size.
  for await (const chunk of assetChunks(asset)) {
    if (at + chunk.length > offset) {
      const start = Math.max(0, offset - at), bytes = chunk.subarray(start, start + left);
      left -= bytes.length; yield bytes;
    }
    at += chunk.length; if (!left) break;
  }
  if (left) throw Error("Incomplete source asset");
}
function stream(iterator: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream({ async pull(c) { try { const next = await iterator.next(); if (next.done) c.close(); else c.enqueue(next.value); } catch (e) { c.error(e); } },
    async cancel() { await iterator.return(undefined); } });
}
export function exportVolumes(s: Session, store: VolumeStore, options: Parameters<typeof exportVolumesUnlocked>[2] = {}) {
  return withSessionLock(s.id, "shared", async () => {
    const current = await (await database()).get("sessions", s.id);
    if (!current || current.deleteRequested) throw Error("Sessiya silinib və ya silinməsi başlayıb.");
    return exportVolumesUnlocked(current, store, options);
  });
}
async function exportVolumesUnlocked(s: Session, store: VolumeStore, options: {
  partBytes?: number; signal?: AbortSignal; progress?: (part: number, bytes: number, resumed: boolean) => void;
} = {}) {
  if (s.status !== "completed" || s.deleteRequested) throw Error("Yalnız bitmiş və silinməyən sessiya ixrac edilə bilər.");
  const partBytes = options.partBytes ?? 64 * 1024 * 1024;
  if (!Number.isSafeInteger(partBytes) || partBytes < 1024 * 1024) throw Error("Invalid volume size");
  const identity = { format: "CATCHER_VOLUMES_V1" as const, session: s.id, count: s.count, assetCount: s.assetCount, assetBytes: s.assetBytes, ended: s.ended };
  let checkpoint: Checkpoint = { ...identity, part: 0, cursor: initial(), previous: null, sha256: null, bytes: 0 };
  const saved = await store.read("checkpoint.json");
  if (saved) {
    const bytes = await new Response(saved).text();
    if (bytes.length > 8192) throw Error("Invalid export checkpoint");
    checkpoint = JSON.parse(bytes);
    for (const [key, value] of Object.entries(identity)) if (checkpoint[key as keyof Checkpoint] !== value) throw Error("Qovluq başqa sessiyaya aiddir və ya sessiya dəyişib.");
    if (!Number.isSafeInteger(checkpoint.part) || checkpoint.part < 0) throw Error("Invalid volume checkpoint");
    // Verify the complete chain on resume: missing/corrupted volumes must never
    // be accepted as a successful export merely because a checkpoint exists.
    let previous: string | null = null;
    for (let part = 0; part < checkpoint.part; part++) {
      options.signal?.throwIfAborted();
      const receipt = await store.read(filename(part) + ".json"), body = await store.read(filename(part));
      if (!receipt || !body) throw Error("Missing completed export volume");
      const proof = JSON.parse(await new Response(receipt).text()) as Checkpoint;
      const actual = await hash(body);
      if (proof.previous !== previous || proof.sha256 !== actual.sha256 || proof.bytes !== actual.bytes || proof.session !== s.id || proof.part !== part + 1)
        throw Error("Export volume integrity check failed");
      previous = actual.sha256;
      if (part + 1 === checkpoint.part && JSON.stringify(proof) !== JSON.stringify(checkpoint)) throw Error("Export checkpoint differs from its volume receipt");
      options.progress?.(part + 1, actual.bytes, true);
    }
  }
  const encoder = new TextEncoder(), db = await database();
  while (checkpoint.cursor.phase !== "done") {
    options.signal?.throwIfAborted();
    const current = await db.get("sessions", s.id);
    if (!current || current.deleteRequested || current.count !== s.count || current.assetBytes !== s.assetBytes) throw Error("Source session changed during export");
    const cursor = { ...checkpoint.cursor }, part = checkpoint.part;
    const sink = (await store.write(filename(part))).getWriter(), digest = await createSHA256();
    let bytes = 0, originalBytes = 0, files = 0, closed = false;
    const zip = new ZipWriter(new WritableStream<Uint8Array>({ async write(chunk) {
      options.signal?.throwIfAborted(); await sink.write(chunk); digest.update(chunk); bytes += chunk.length;
    }, async close() { await sink.close(); closed = true; }, async abort(error) { await sink.abort(error); closed = true; } }), { useWebWorkers: false, level: 1, zip64: true });
    const json = (value: unknown) => new Blob([JSON.stringify(value)]).stream();
    try {
      await zip.add("volume.json", json({ ...identity, part, start: cursor, sessionMetadata: s }), { signal: options.signal });
      while (originalBytes < partBytes && files < 1024 && cursor.phase !== "done") {
        options.signal?.throwIfAborted();
        if (cursor.phase === "records") {
          const rows = await recordPage(s.id, cursor.record, 100);
          if (!rows.length) { cursor.phase = "assets"; continue; }
          const data = encoder.encode(rows.map((r) => JSON.stringify(r) + "\n").join(""));
          await zip.add("records/" + String(rows[0]!.id).padStart(16, "0") + ".jsonl", new Blob([data]).stream(), { signal: options.signal });
          cursor.record = rows.at(-1)!.id!; originalBytes += data.length; files++; continue;
        }
        const isAsset = cursor.phase === "assets";
        const asset = isAsset ? (await db.getAll("assets", IDBKeyRange.bound([s.id, cursor.asset], [s.id, "\uffff"], cursor.offset === 0), 1))[0] : undefined;
        let journal;
        if (!isAsset) {
          let after = cursor.journal;
          for (;;) {
            const rows = await db.getAll("journal", IDBKeyRange.lowerBound(after, cursor.offset === 0 || after !== cursor.journal), 64);
            journal = rows.find((r) => r.session === s.id);
            if (journal || !rows.length) break;
            after = rows.at(-1)!.id;
          }
        }
        if (isAsset && !asset) { cursor.phase = "journal"; continue; }
        if (!isAsset && !journal) { cursor.phase = "done"; continue; }
        const item = asset ?? { session: s.id, hash: "", bytes: journal!.bytes, mime: journal!.mime, chunkId: journal!.id, chunks: journal!.chunks };
        const name = isAsset ? "assets/" + item.hash : "incomplete/" + journal!.id;
        const length = Math.min(item.bytes - cursor.offset, 1024 * 1024);
        if (length < 0) throw Error("Invalid source offset");
        if (cursor.offset === 0) {
          const { data: _data, ...metadata } = item;
          await zip.add(name + ".json", json(isAsset ? metadata : journal), { signal: options.signal });
        }
        if (item.bytes === 0) {
          if (isAsset) cursor.asset = item.hash; else cursor.journal = journal!.id;
          files++; continue;
        }
        await zip.add(name + "/" + String(cursor.offset).padStart(16, "0"), stream(fragment(item, cursor.offset, length)), { signal: options.signal });
        originalBytes += length; cursor.offset += length; files++;
        if (isAsset) cursor.asset = item.hash; else cursor.journal = journal!.id;
        if (cursor.offset === item.bytes) cursor.offset = 0;
      }
      await zip.add("next.json", json(cursor), { signal: options.signal });
      await zip.close();
      const next: Checkpoint = { ...identity, part: part + 1, cursor, previous: checkpoint.sha256, sha256: digest.digest("hex"), bytes };
      for (const name of [filename(part) + ".json", "checkpoint.json"]) {
        const writer = (await store.write(name)).getWriter();
        try { await writer.write(encoder.encode(JSON.stringify(next))); await writer.close(); }
        catch (error) { await writer.abort(error).catch(() => {}); throw error; } finally { writer.releaseLock(); }
      }
      checkpoint = next;
      options.progress?.(checkpoint.part, bytes, false);
    } finally { if (!closed) await sink.abort().catch(() => {}); sink.releaseLock(); }
  }
  return { parts: checkpoint.part, complete: true };
}

export function directoryVolumes(directory: FileSystemDirectoryHandle): VolumeStore {
  return {
    async read(name) {
      try { return (await (await directory.getFileHandle(name)).getFile()).stream(); }
      catch (error) { if (error instanceof DOMException && error.name === "NotFoundError") return null; throw error; }
    },
    async write(name) { return (await directory.getFileHandle(name, { create: true })).createWritable(); },
  };
}
