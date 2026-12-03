import { ZipWriter, BlobReader } from "@zip.js/zip.js";
import { assets, database, records } from "../storage/database";
import { FORMAT, type Session } from "../core/protocol";
import { harStream } from "./har";
import { warcStream } from "./warc";
import { artifactIndex, coverage, streamHistory } from "./report";
import { archiveReadme, siteManifest, sitePath } from "./site";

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
  const db = await database();
  for await (const row of records(s.id)) {
    if (row.event.kind !== "asset") continue;
    const artifact = row.event;
    const path = artifact.purpose === "storage"
      ? "storage/" + artifact.hash + ".json" : sitePath(artifact);
    if (!path || paths.has(path)) continue;
    const asset = await db.get("assets", [s.id, artifact.hash]);
    if (!asset) continue;
    paths.add(path);
    await zip.add(path, new BlobReader(asset.data));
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
