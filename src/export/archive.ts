import { ZipWriter, BlobReader } from "@zip.js/zip.js";
import { assets, records } from "../storage/database";
import { FORMAT, type Session } from "../core/protocol";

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
  for await (const asset of assets(s.id))
    await zip.add("assets/" + asset.hash, new BlobReader(asset.data));
  await zip.close();
}
