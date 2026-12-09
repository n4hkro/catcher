import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ZipReader, BlobReader, Uint8ArrayWriter } from "@zip.js/zip.js";
import { openAsBlob } from "node:fs";
import { contained, destination, file, jsonLines, main } from "./io";

async function digest(name: string) {
  const hash = createHash("sha256"); let bytes = 0;
  for await (const chunk of createReadStream(name)) { hash.update(chunk); bytes += chunk.length; }
  return { sha256: hash.digest("hex"), bytes };
}
/** Verify every volume and reconstruct the compact archive directory. No site
 * code is evaluated; only fixed paths, hashes and numeric fragments are accepted. */
export async function assemble(input: string, output: string) {
  const checkpoint = JSON.parse((await file(await contained(input, "checkpoint.json"), 8192)).toString());
  if (checkpoint.format !== "CATCHER_VOLUMES_V1" || checkpoint.cursor?.phase !== "done" ||
      !Number.isSafeInteger(checkpoint.part) || checkpoint.part < 1) throw Error("Incomplete or invalid volume set");
  await destination(output);
  await mkdir(path.join(output, "assets")); await mkdir(path.join(output, "incomplete"));
  for (const name of ["records.jsonl", "assets.jsonl", "journal.jsonl"]) await writeFile(path.join(output, name), "", { flag: "wx" });
  let previous: string | null = null, lastRecord = -1, records = 0, session: unknown;
  for (let part = 0; part < checkpoint.part; part++) {
    const name = "part-" + String(part).padStart(8, "0") + ".zip";
    const receipt = JSON.parse((await file(await contained(input, name + ".json"), 8192)).toString());
    const archive = await contained(input, name), actual = await digest(archive);
    if (receipt.format !== checkpoint.format || receipt.session !== checkpoint.session || receipt.part !== part + 1 ||
        receipt.previous !== previous || receipt.sha256 !== actual.sha256 || receipt.bytes !== actual.bytes) throw Error("Invalid volume: " + name);
    if (part + 1 === checkpoint.part && JSON.stringify(receipt) !== JSON.stringify(checkpoint)) throw Error("Checkpoint mismatch");
    previous = actual.sha256;
    const zip = new ZipReader(new BlobReader(await openAsBlob(archive)), { useWebWorkers: false });
    try {
      const entries = await zip.getEntries();
      if (entries.length > 2052) throw Error("Too many entries in a volume");
      const seen = new Set<string>();
      for (const entry of entries) {
        if (entry.directory || entry.encrypted || entry.uncompressedSize > 32 * 1024 * 1024 || seen.has(entry.filename)) throw Error("Invalid volume entry");
        seen.add(entry.filename);
        const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true });
        if (entry.filename === "volume.json") {
          const metadata = JSON.parse(new TextDecoder().decode(bytes));
          if (metadata.session !== checkpoint.session || metadata.part !== part) throw Error("Volume identity mismatch");
          session = metadata.sessionMetadata; continue;
        }
        if (entry.filename === "next.json") continue;
        if (/^records\/\d{16}\.jsonl$/.test(entry.filename)) {
          for (const line of new TextDecoder().decode(bytes).trim().split("\n")) {
            const row = JSON.parse(line);
            if (row.session !== checkpoint.session || !Number.isSafeInteger(row.id) || row.id <= lastRecord) throw Error("Record order/identity mismatch");
            lastRecord = row.id; records++;
          }
          await appendFile(path.join(output, "records.jsonl"), bytes); continue;
        }
        const match = /^(assets\/([a-f0-9]{64})|incomplete\/([a-f0-9-]{36}))(\.json|\/(\d{16}))$/.exec(entry.filename);
        if (!match) throw Error("Unexpected or unsafe volume path: " + entry.filename);
        const target = path.join(output, match[1]!);
        if (match[4] === ".json") {
          const metadata = JSON.parse(new TextDecoder().decode(bytes));
          if (metadata.session !== checkpoint.session || (match[2] ? metadata.hash !== match[2] : metadata.id !== match[3])) throw Error("Asset identity mismatch");
          await writeFile(target, "", { flag: "wx" });
          await appendFile(path.join(output, match[2] ? "assets.jsonl" : "journal.jsonl"), JSON.stringify({ ...metadata, filePath: match[1], ...(match[3] ? { complete: false } : {}) }) + "\n");
        } else {
          const offset = Number(match[5]);
          if (!Number.isSafeInteger(offset)) throw Error("Invalid fragment offset");
          let size = 0;
          try { size = (await stat(target)).size; }
          catch (error) {
            if (!(error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT")) throw error;
          }
          if (size !== offset) throw Error("Missing, repeated or misordered fragment");
          await appendFile(target, bytes);
        }
      }
    } finally { await zip.close(); }
  }
  if (records !== checkpoint.count) throw Error("Record count mismatch");
  let assets = 0, bytes = 0;
  for await (const metadata of jsonLines(path.join(output, "assets.jsonl"))) {
    const actual = await digest(path.join(output, String(metadata.filePath)));
    if (actual.sha256 !== metadata.hash || actual.bytes !== metadata.bytes) throw Error("Original asset integrity failure");
    assets++; bytes += actual.bytes;
  }
  for await (const metadata of jsonLines(path.join(output, "journal.jsonl")))
    if ((await stat(path.join(output, String(metadata.filePath)))).size !== metadata.bytes) throw Error("Incomplete journal prefix");
  if (assets !== checkpoint.assetCount || bytes !== checkpoint.assetBytes) throw Error("Asset totals mismatch");
  await writeFile(path.join(output, "session.json"), JSON.stringify({ format: "CATCHER", schemaVersion: 2, session, profile: "compact" }), { flag: "wx" });
  return { parts: checkpoint.part, records, assets, bytes };
}
main(import.meta.url, async () => {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error("Usage: npm run assemble -- VOLUMES_DIRECTORY EMPTY_OUTPUT_DIRECTORY");
  console.log(JSON.stringify(await assemble(input, output)));
});
