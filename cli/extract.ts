import path from "node:path";
import { writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  array,
  destination,
  inventory,
  json,
  main,
  object,
  string,
} from "./io";

export async function extractDocuments(
  doc: Record<string, unknown>,
  dir: string,
) {
  if (doc.format !== "AVIS_RAW_CAPTURE_V1")
    throw Error("Expected V1 inventory with form-file records.");
  await destination(dir);
  const groups = new Map<
    string,
    { parts: Map<number, string>; end?: Record<string, unknown>; bad: boolean }
  >();
  for (const row of array(doc.records)) {
    const r = object(row),
      e = object(r.data),
      part = object(e.part);
    if (
      part.type !== "form-file" ||
      !["raw-body-chunk", "raw-body-end"].includes(string(e.kind))
    )
      continue;
    const key = JSON.stringify([
      r.frameId,
      e.requestId,
      e.direction,
      part.index,
    ]);
    let g = groups.get(key);
    if (!g) {
      g = { parts: new Map(), bad: false };
      groups.set(key, g);
    }
    if (e.kind === "raw-body-end") {
      if (g.end) g.bad = true;
      g.end = e;
    } else {
      const i = e.index;
      const encoded = string(e.data);
      if (
        typeof i !== "number" ||
        !Number.isSafeInteger(i) ||
        i < 0 ||
        g.parts.has(i) ||
        e.encoding !== "base64" ||
        !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
          encoded,
        )
      )
        g.bad = true;
      else g.parts.set(i, encoded);
    }
  }
  const index = [];
  for (const [key, g] of groups) {
    const parts = [...g.parts].sort((a, b) => a[0] - b[0]);
    const complete =
      !g.bad &&
      !!g.end &&
      !g.end.error &&
      !g.end.unavailable &&
      !g.end.truncated &&
      g.end.chunks === parts.length &&
      parts.every(([i], n) => i === n);
    const data = Buffer.concat(parts.map(([, s]) => Buffer.from(s, "base64")));
    const ok = complete && g.end?.bytesCaptured === data.length;
    const name = createHash("sha256").update(key).digest("hex") + ".bin";
    if (ok) await writeFile(path.join(dir, name), data, { flag: "wx" });
    index.push({
      part: key,
      complete: ok,
      file: ok ? name : null,
      bytes: data.length,
    });
  }
  await json(path.join(dir, "index.json"), index);
}
main(import.meta.url, async () => {
  const [, , input, dir] = process.argv;
  if (!input || !dir)
    throw Error("Usage: npm run extract -- legacy.json OUTPUT_DIR");
  await extractDocuments(await inventory(input), dir);
});
