import { ZipWriter, BlobReader } from "@zip.js/zip.js";
import { assets, database, records } from "../storage/database";
import { FORMAT, LIMITS, type Session } from "../core/protocol";
import { harStream } from "./har";
import { warcStream } from "./warc";
import { artifactIndex, coverage, streamHistory } from "./report";
import { archiveReadme, siteManifest, sitePath } from "./site";
import { representationExtension } from "../core/urls";
import { originalSources } from "./sources";

async function* inventory(s: Session) {
  yield '{"format":' +
    JSON.stringify(FORMAT) +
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
  const iterator = inventory(s),
    encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const r = await iterator.next();
        if (r.done) c.close();
        else c.enqueue(encoder.encode(r.value));
      } catch (e) {
        c.error(e);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}
export async function exportTo(
  s: Session,
  kind: "json" | "zip",
  sink: WritableStream<Uint8Array>,
) {
  if (s.status !== "completed") throw Error("Əvvəl sessiyanı dayandırın.");
  if (kind === "json") {
    await jsonStream(s).pipeTo(sink);
    return;
  }
  const zip = new ZipWriter(sink, { useWebWorkers: false, level: 0 });
  await zip.add("inventory.json", jsonStream(s));
  await zip.add("network.har", harStream(s));
  await zip.add("archive.warc", warcStream(s));
  await zip.add(
    "coverage.json",
    new BlobReader(
      new Blob([JSON.stringify(await coverage(s), null, 2)], {
        type: "application/json",
      }),
    ),
  );
  await zip.add("artifacts.jsonl", artifactIndex(s));
  await zip.add("streams.jsonl", streamHistory(s));
  await zip.add("README.txt", new BlobReader(new Blob([archiveReadme])));
  await zip.add("site/manifest.jsonl", siteManifest(s));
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
      await zip.add(path, new BlobReader(asset.data));
    }
    if (artifact.purpose === "source-map" && !maps.has(artifact.hash)) {
      maps.add(artifact.hash);
      const sources = originalSources(JSON.parse(await asset.data.text()), artifact.hash, LIMITS.sourceFiles - sourceFiles);
      const index = [];
      for (const { content, ...entry } of sources) {
        if (entry.file && content !== null) {
          await zip.add(entry.file, new BlobReader(new Blob([content], { type: "text/plain;charset=utf-8" })));
          sourceFiles++;
        }
        index.push(entry);
      }
      await zip.add("sources/" + artifact.hash + "/manifest.json",
        new BlobReader(new Blob([JSON.stringify({ map: "assets/" + artifact.hash, sources: index })], { type: "application/json" })));
    }
  }
  for await (const asset of assets(s.id)) {
    await zip.add("assets/" + asset.hash, new BlobReader(asset.data));
    if (asset.mime === "multipart/related")
      await zip.add(
        "pages/" + asset.hash + ".mhtml",
        new BlobReader(asset.data),
      );
    if (asset.mime === "image/png")
      await zip.add(
        "images/" + asset.hash + ".png",
        new BlobReader(asset.data),
      );
  }
  await zip.close();
}
