import {
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createReadStream, createWriteStream } from "node:fs";
import { once } from "node:events";

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
export function string(value: unknown) {
  return typeof value === "string" ? value : "";
}
export async function file(name: string, limit: number) {
  const info = await stat(name);
  if (!info.isFile() || info.size > limit)
    throw Error("File size/type outside limit: " + name);
  const b = await readFile(name);
  if (b.length > limit) throw Error("File exceeded size budget");
  return b;
}
export async function inventory(name: string) {
  const doc = object(
    JSON.parse((await file(name, 384 * 1024 * 1024)).toString()),
  );
  if (
    !["CATCHER", "RAW_CAPTURE_V2", "AVIS_RAW_CAPTURE_V1"].includes(
      string(doc.format),
    ) ||
    !Array.isArray(doc.records)
  )
    throw Error("Unsupported inventory");
  return doc;
}
/** JSONL uses a per-record parser guard, independent of session size. */
export async function* jsonLines(name: string) {
  let pending = "";
  for await (const chunk of createReadStream(name, { encoding: "utf8", highWaterMark: 64 * 1024 })) {
    pending += chunk;
    let start = 0, end: number;
    while ((end = pending.indexOf("\n", start)) >= 0) {
      const line = pending.slice(start, end); start = end + 1;
      if (line.length > 32 * 1024 * 1024) throw Error("JSONL record exceeds parser budget");
      if (line.trim()) yield object(JSON.parse(line));
    }
    pending = pending.slice(start);
    if (pending.length > 32 * 1024 * 1024) throw Error("JSONL record exceeds parser budget");
  }
  if (pending.trim()) yield object(JSON.parse(pending));
}
export async function* inventoryEntries(name: string, section: "records" | "assets") {
  if ((await stat(name)).isDirectory()) { yield* jsonLines(path.join(name, section + ".jsonl")); return; }
  if (name.endsWith(".jsonl")) { yield* jsonLines(name); return; }
  const doc = await inventory(name);
  for (const row of array(doc[section])) yield object(row);
}
export function jsonArrayWriter(name: string) {
  const stream = createWriteStream(name, { flags: "wx" });
  let failed: Error | undefined, first = true;
  stream.on("error", (error) => { failed = error; });
  stream.write("[\n");
  return {
    async write(value: unknown) {
      if (failed) throw failed;
      const text = (first ? "" : ",\n") + JSON.stringify(value); first = false;
      if (!stream.write(text)) await once(stream, "drain");
    },
    async close() { if (failed) throw failed; const done = once(stream, "finish"); stream.end("\n]\n"); await done; },
    abort() { stream.destroy(); },
  };
}
export async function destination(dir: string) {
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw Error("Use an empty output directory");
}
export async function json(name: string, value: unknown) {
  await writeFile(name, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}
export async function contained(root: string, rel: string) {
  const base = await realpath(root),
    target = await realpath(path.resolve(base, rel));
  if (!target.startsWith(base + path.sep))
    throw Error("Asset outside input directory");
  return target;
}
export function main(url: string, run: () => Promise<void>) {
  if (
    process.argv[1] &&
    url === pathToFileURL(path.resolve(process.argv[1])).href
  )
    void run().catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
