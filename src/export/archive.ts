import { ZipWriter, BlobReader } from "@zip.js/zip.js";
import { assetBlob, assetStream, assets, database, journals, records } from "../storage/database";
import { EXPORT_VERSION, FORMAT, LIMITS, type Session } from "../core/protocol";
import { textStream } from "./streams";
import { harStream } from "./har";
import { warcStream } from "./warc";
import { artifactIndex, coverage, streamHistory } from "./report";
import { archiveReadme, siteManifest, sitePath } from "./site";
import { representationExtension } from "../core/urls";
import { originalSources } from "./sources";
import { withSessionLock } from "../storage/session-lock";

async function* inventory(s: Session) {
  yield '{"format":' +
    JSON.stringify(FORMAT) +
    ',"schemaVersion":' + EXPORT_VERSION +
    ',"session":' +
    JSON.stringify(s) +
    ',"records":[';
  let first = true;
  for await (const e of records(s.id)) {
    yield (first ? "" : ",") + JSON.stringify(e);
    first = false;
  }
  yield '],"assets":[';
  first = true;
  for await (const { data: _data, ...meta } of assets(s.id)) {
    yield (first ? "" : ",") +
      JSON.stringify({ ...meta, filePath: "assets/" + meta.hash });
    first = false;
  }
  yield "]}";
}
export function jsonStream(s: Session) {
  return textStream(inventory(s));
}
export async function exportTo(
  s: Session, kind: "json" | "zip", sink: WritableStream<Uint8Array>, options: Parameters<typeof exportUnlocked>[3] = {},
) {
  try {
    return await withSessionLock(s.id, "shared", async () => {
      const current = await (await database()).get("sessions", s.id);
      if (!current) throw Error("Sessiya artıq silinib.");
      return exportUnlocked(current, kind, sink, options);
    });
  } catch (error) { await sink.abort(error).catch(() => {}); throw error; }
}
async function exportUnlocked(
  s: Session,
  kind: "json" | "zip",
  sink: WritableStream<Uint8Array>,
  options: { profile?: "compact" | "compatibility"; signal?: AbortSignal; progress?: (file: string, files: number) => void } = {},
) {
  if (s.status !== "completed") throw Error("Əvvəl sessiyanı dayandırın.");
  if (s.deleteRequested) throw Error("Sessiyanın silinməsi başlayıb. Silinməni idarəetmə panelində tamamlayın.");
  if (kind === "json") {
    await jsonStream(s).pipeTo(sink, { signal: options.signal });
    return;
  }
  const destination = sink.getWriter();
  let finalized = false;
  // ZIP headers and small files otherwise cause thousands of tiny disk writes.
  // This fixed buffer is independent of the archive's total size/file count.
  let pending = new Uint8Array(1024 * 1024), used = 0;
  const flush = async () => {
    if (!used) return;
    options.signal?.throwIfAborted();
    await destination.write(pending.subarray(0, used));
    options.signal?.throwIfAborted();
    pending = new Uint8Array(pending.length); used = 0;
  };
  const output = new WritableStream<Uint8Array>({
    async write(bytes) {
      options.signal?.throwIfAborted();
      for (let at = 0; at < bytes.length;) {
        const count = Math.min(bytes.length - at, pending.length - used);
        pending.set(bytes.subarray(at, at + count), used); used += count; at += count;
        if (used === pending.length) await flush();
      }
    },
    async close() { await flush(); await destination.close(); finalized = true; destination.releaseLock(); },
    async abort(reason) { await destination.abort(reason); finalized = true; destination.releaseLock(); },
  });
  const zip = new ZipWriter(output, { useWebWorkers: false, level: 1, zip64: true });
  try {
  const compact = options.profile === "compact";
  let files = 0;
  const add = async (path: string, body: ReadableStream<Uint8Array> | BlobReader) => {
    options.signal?.throwIfAborted();
    options.progress?.(path, files);
    await zip.add(path, body, { signal: options.signal });
    files++;
  };
  await add("session.json", new BlobReader(new Blob([JSON.stringify({ format: FORMAT, schemaVersion: EXPORT_VERSION, session: s, profile: options.profile ?? "compatibility" })])));
  await add("records.jsonl", textStream((async function* () { for await (const row of records(s.id)) yield JSON.stringify(row) + "\n"; })()));
  await add("assets.jsonl", textStream((async function* () {
    for await (const { data: _data, ...asset } of assets(s.id)) yield JSON.stringify({ ...asset, filePath: "assets/" + asset.hash }) + "\n";
  })()));
  await add("journal.jsonl", textStream((async function* () {
    for await (const row of journals(s.id)) yield JSON.stringify({ ...row, complete: false, filePath: "incomplete/" + row.id }) + "\n";
  })()));
  // A revoked origin or a completed session can prevent finalizing an intent.
  // Export its committed prefix as explicitly incomplete, without discarding bytes.
  for await (const row of journals(s.id)) await add("incomplete/" + row.id, assetStream({
    session: s.id, hash: "", mime: row.mime, bytes: row.bytes, chunkId: row.id, chunks: row.chunks, complete: false,
  }));
  if (compact) {
    await add("inventory.json", jsonStream(s));
    await add("site/manifest.jsonl", siteManifest(s, true));
    await add("README.txt", new BlobReader(new Blob(["Compact archive: original bytes occur once in assets/. records.jsonl + assets.jsonl + session.json support streaming analysis. inventory.json is retained for legacy tools. Partial records and journal.jsonl identify unfinished captures. HAR/WARC and duplicated directory views are available in compatibility export.\n"])));
    for await (const asset of assets(s.id)) await add("assets/" + asset.hash, assetStream(asset));
    options.signal?.throwIfAborted();
    await zip.close();
    return;
  }
  await add("inventory.json", jsonStream(s));
  await add("network.har", harStream(s));
  await add("archive.warc", warcStream(s));
  await add(
    "coverage.json",
    new BlobReader(
      new Blob([JSON.stringify(await coverage(s), null, 2)], {
        type: "application/json",
      }),
    ),
  );
  await add("artifacts.jsonl", artifactIndex(s));
  await add("streams.jsonl", streamHistory(s));
  await add("README.txt", new BlobReader(new Blob([archiveReadme])));
  await add("site/manifest.jsonl", siteManifest(s));
  const paths = new Set<string>();
  const maps = new Set<string>();
  let sourceFiles = 0;
  const db = await database();
  for await (const row of records(s.id)) {
    if (row.event.kind !== "asset") continue;
    const artifact = row.event;
    const extension = representationExtension("", artifact.mime);
    const generated = ["canvas", "embedded-resource"].includes(artifact.purpose ?? "");
    const path = artifact.purpose === "runtime" || artifact.purpose === "listeners"
      ? "runtime/" + (artifact.purpose === "runtime" ? "state" : "listeners") + "/" + artifact.hash + ".json"
      : artifact.purpose === "shader" ? "runtime/shaders/" + artifact.hash + (artifact.mime === "text/wgsl" ? ".wgsl" : ".glsl")
      : artifact.purpose === "storage"
      ? "storage/" + artifact.hash + ".json"
      : artifact.purpose === "opfs-file" ? "storage/opfs/files/" + artifact.hash
      : generated ? "generated/" + artifact.hash + "." + (/^[a-z\d]{1,10}$/i.test(extension) ? extension : "bin")
      : sitePath(artifact);
    if (!path || (paths.has(path) && (artifact.purpose !== "source-map" || maps.has(artifact.hash)))) continue;
    const asset = await db.get("assets", [s.id, artifact.hash]);
    if (!asset) continue;
    if (!paths.has(path)) {
      paths.add(path);
      await add(path, assetStream(asset));
    }
    if (artifact.purpose === "source-map" && !maps.has(artifact.hash)) {
      maps.add(artifact.hash);
      const sources = originalSources(JSON.parse(await (await assetBlob(asset)).text()), artifact.hash, LIMITS.sourceFiles - sourceFiles);
      const index = [];
      for (const { content, ...entry } of sources) {
        if (entry.file && content !== null) {
          await add(entry.file, new BlobReader(new Blob([content], { type: "text/plain;charset=utf-8" })));
          sourceFiles++;
        }
        index.push(entry);
      }
      await add("sources/" + artifact.hash + "/manifest.json",
        new BlobReader(new Blob([JSON.stringify({ map: "assets/" + artifact.hash, sources: index })], { type: "application/json" })));
    }
  }
  for await (const asset of assets(s.id)) {
    await add("assets/" + asset.hash, assetStream(asset));
    if (asset.mime === "multipart/related")
      await add(
        "pages/" + asset.hash + ".mhtml",
        assetStream(asset),
      );
    if (asset.mime === "image/png")
      await add(
        "images/" + asset.hash + ".png",
        assetStream(asset),
      );
  }
  await zip.close();
  } finally {
    if (!finalized) { await destination.abort().catch(() => {}); destination.releaseLock(); }
  }
}
