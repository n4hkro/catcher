import path from "node:path";
import { createHash } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import {
  array,
  contained,
  file,
  inventory,
  json,
  main,
  object,
  string,
} from "./io";
import { brief, representationExtension } from "../src/core/urls";
const MAX = 32 * 1024 * 1024;
function schema(x: unknown, depth = 0): unknown {
  if (depth > 4) return "…";
  if (x === null) return "null";
  if (Array.isArray(x))
    return {
      array: x.length,
      sample: x.length ? schema(x[0], depth + 1) : null,
    };
  if (typeof x === "object")
    return Object.fromEntries(
      Object.entries(x)
        .slice(0, 50)
        .map(([k, v]) => [k, schema(v, depth + 1)]),
    );
  return typeof x;
}
export async function inspect(
  bytes: Buffer,
  extension: string,
): Promise<unknown> {
  const ext = extension.toLowerCase(),
    text = () => bytes.toString("utf8");
  if (["js", "mjs", "cjs", "jsx", "ts", "tsx"].includes(ext)) {
    const { init, parse } = await import("es-module-lexer");
    await init;
    const source = text();
    const { parse: ast } = await import("@babel/parser");
    const program = ast(source, {
      sourceType: "unambiguous",
      plugins: ["typescript", "jsx"],
      errorRecovery: true,
    }).program;
    const candidates = new Map<
      string,
      { value: string; line: number | undefined }
    >();
    const queue: unknown[] = [program];
    let visited = 0;
    while (queue.length && visited++ < 200_000) {
      const node = object(queue.pop());
      if (
        node.type === "StringLiteral" &&
        typeof node.value === "string" &&
        /^(?:https?:\/\/|wss?:\/\/|\/(?![/*]))/.test(node.value) &&
        node.value.length <= 2048
      )
        candidates.set(node.value, {
          value: node.value,
          line: object(object(node.loc).start).line as number | undefined,
        });
      for (const [key, value] of Object.entries(node)) {
        if (["loc", "tokens", "comments", "extra"].includes(key)) continue;
        if (Array.isArray(value)) {
          for (const item of value)
            if (item && typeof item === "object") queue.push(item);
        } else if (value && typeof value === "object") queue.push(value);
      }
    }
    let imports: unknown[] = [],
      exports: string[] = [];
    let moduleError = false;
    try {
      const [im, ex] = parse(source);
      imports = im.slice(0, 10000).map((x) => ({
        specifier: "specifier" in x ? (x.specifier ?? null) : null,
        dynamic: x.type === "dynamic",
        offset: x.start,
      }));
      exports = ex.slice(0, 10000).map((x) => ("name" in x ? x.name : "*"));
    } catch {
      moduleError = true;
    }
    return {
      imports,
      exports,
      moduleError,
      endpointCandidates: [...candidates.values()].slice(0, 10000),
      candidateMeaning:
        "Static string literals only; these are not proof of requests or existing routes.",
      astTraversalTruncated: queue.length > 0,
      statements: program.body
        .slice(0, 10000)
        .map((n) => ({ type: n.type, line: n.loc?.start.line })),
    };
  }
  if (ext === "map") {
    const { TraceMap, decodedMappings } = await import(
      "@jridgewell/trace-mapping"
    );
    const m = new TraceMap(text());
    return {
      sources: m.sources,
      embedded: m.sourcesContent?.map((s) => s !== null),
      mappedLines: decodedMappings(m).length,
    };
  }
  if (ext === "css") {
    const css = await import("css-tree"),
      ast = css.parse(text()),
      urls = new Set<string>(),
      rules = new Set<string>(),
      properties = new Set<string>();
    css.walk(ast, (n) => {
      if (n.type === "Url") urls.add(n.value);
      if (n.type === "Atrule") rules.add(n.name);
      if (n.type === "Declaration") properties.add(n.property);
    });
    return {
      urls: [...urls],
      atRules: [...rules],
      properties: [...properties],
    };
  }
  if (["html", "htm", "svg", "xml"].includes(ext)) {
    const { JSDOM } = await import("jsdom");
    const dom = new JSDOM(text(), {
      contentType:
        ext === "svg" || ext === "xml" ? "application/xml" : "text/html",
    });
    try {
      const d = dom.window.document;
      const tags: Record<string, number> = Object.create(null);
      for (const e of d.querySelectorAll("*"))
        tags[e.localName] = (tags[e.localName] ?? 0) + 1;
      const { Readability } = await import("@mozilla/readability");
      const article =
        ext === "html" || ext === "htm"
          ? new Readability(d.cloneNode(true) as Document).parse()
          : null;
      return {
        tags,
        headings: Array.from(d.querySelectorAll("h1,h2,h3"))
          .slice(0, 1000)
          .map((e) => brief(e.textContent)),
        templates: d.querySelectorAll("template").length,
        article: article
          ? {
              title: article.title,
              byline: article.byline,
              length: article.length,
              text: article.textContent,
            }
          : null,
      };
    } finally {
      dom.window.close();
    }
  }
  if (["json", "webmanifest", "gltf", "geojson"].includes(ext)) {
    const data = JSON.parse(text()),
      o = object(data);
    return {
      schema: schema(data),
      manifest:
        ext === "webmanifest"
          ? { name: o.name, display: o.display, icons: array(o.icons).length }
          : undefined,
      scenes: ext === "gltf" ? array(o.scenes).length : undefined,
      layerIds: Array.isArray(o.layers)
        ? o.layers.slice(0, 1000).map((l) => object(l).id)
        : undefined,
    };
  }
  if (ext === "csv" || ext === "tsv") {
    const { default: Papa } = await import("papaparse");
    const result = Papa.parse(text(), {
      header: true,
      delimiter: ext === "tsv" ? "\t" : "",
      skipEmptyLines: true,
    });
    return {
      columns: result.meta.fields,
      rows: result.data.length,
      errors: result.errors.slice(0, 20).map((e) => e.code),
    };
  }
  if (ext === "graphql" || ext === "gql") {
    const { parse } = await import("graphql");
    return {
      operations: parse(text(), { maxTokens: 100000 }).definitions.map((d) => ({
        kind: d.kind,
        name: "name" in d ? d.name?.value : null,
      })),
    };
  }
  if (ext === "vtt") {
    const { WebVTTParser } = (await import("webvtt-parser")).default;
    return {
      cues: new WebVTTParser()
        .parse(text())
        .cues.slice(0, 10000)
        .map((c) => ({ start: c.startTime, end: c.endTime, text: c.text })),
    };
  }
  if (ext === "parquet") {
    const { parquetMetadata } = await import("hyparquet");
    const m = parquetMetadata(Uint8Array.from(bytes).buffer);
    return {
      rows: String(m.num_rows),
      groups: m.row_groups.length,
      fields: m.schema.map((f) => f.name),
    };
  }
  if (ext === "arrow") {
    const { tableFromIPC } = await import("apache-arrow");
    const t = tableFromIPC(bytes);
    return {
      rows: t.numRows,
      batches: t.batches.length,
      columns: t.schema.fields.map((f) => ({
        name: f.name,
        type: String(f.type),
      })),
    };
  }
  if (ext === "msgpack") {
    const { decode } = await import("@msgpack/msgpack");
    return {
      schema: schema(
        decode(bytes, { maxArrayLength: 100000, maxMapLength: 100000 }),
      ),
    };
  }
  if (ext === "mvt") {
    const { VectorTile } = await import("@mapbox/vector-tile");
    const { PbfReader } = await import("pbf");
    const t = new VectorTile(new PbfReader(bytes));
    return {
      layers: Object.values(t.layers).map((l) => ({
        name: l.name,
        extent: l.extent,
        features: l.length,
      })),
    };
  }
  if (ext === "xlsx" || ext === "docx") {
    const { ZipReader, Uint8ArrayReader } = await import("@zip.js/zip.js");
    const reader = new ZipReader(new Uint8ArrayReader(bytes));
    let expanded = 0,
      count = 0;
    try {
      for await (const entry of reader.getEntriesGenerator()) {
        if (
          ++count > 2000 ||
          (expanded += entry.uncompressedSize) > 64 * 1024 * 1024 ||
          entry.encrypted
        )
          throw Error("Office archive exceeds processing budget");
      }
    } finally {
      await reader.close();
    }
    if (ext === "docx") {
      const { extractRawText } = await import("mammoth");
      const result = await extractRawText({ buffer: bytes });
      return {
        text: result.value.slice(0, 100000),
        truncated: result.value.length > 100000,
        warnings: result.messages.length,
      };
    }
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Uint8Array.from(bytes).buffer);
    return {
      sheets: wb.worksheets.map((w) => ({
        name: w.name,
        rows: w.rowCount,
        columns: w.columnCount,
      })),
    };
  }
  if (ext === "pdf") {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({
      data: Uint8Array.from(bytes),
      useSystemFonts: false,
    });
    try {
      const d = await task.promise;
      return {
        pages: d.numPages,
        outline: (await d.getOutline())?.map((n) => n.title) ?? [],
      };
    } finally {
      await task.destroy();
    }
  }
  if (ext === "wasm") {
    const m = new WebAssembly.Module(Uint8Array.from(bytes));
    return {
      imports: WebAssembly.Module.imports(m),
      exports: WebAssembly.Module.exports(m),
    };
  }
  const signature = await fileTypeFromBuffer(bytes).catch(() => undefined);
  return { detected: signature ?? null };
}
main(import.meta.url, async () => {
  const [, , input, arg, out] = process.argv;
  if (!input)
    throw Error(
      "Usage: npm run assets -- FILE OUTPUT.json | INVENTORY ASSETS_DIR OUTPUT.json",
    );
  if (!out) {
    if (!arg) throw Error("Output path required");
    const b = await file(input, MAX);
    await json(arg, {
      bytes: b.length,
      sha256: createHash("sha256").update(b).digest("hex"),
      analysis: await inspect(b, path.extname(input).slice(1)),
    });
    return;
  }
  const doc = await inventory(input);
  const results = [];
  let total = 0;
  const paths = new Map<string, string>();
  for (const row of array(doc.records)) {
    const event = object(object(row).event);
    if (event.kind === "asset")
      paths.set(
        string(event.hash),
        string(event.rawUrl) || string(object(event.url).path),
      );
  }
  for (const item of array(doc.assets).slice(0, 1000)) {
    const a = object(item),
      rel = string(a.filePath),
      hash = string(a.hash);
    try {
      const filename = await contained(
        arg!,
        doc.format === "RAW_CAPTURE_V2" ? rel.replace(/^assets\//, "") : rel,
      );
      const bytes = await file(
        filename,
        Math.min(MAX, 256 * 1024 * 1024 - total),
      );
      total += bytes.length;
      const sha = createHash("sha256").update(bytes).digest("hex");
      if (hash && hash !== sha) throw Error("Content hash mismatch");
      const source = paths.get(hash) || string(a.url) || rel;
      const hint = new URL(source, "https://asset.invalid");
      const ext = representationExtension(hint.href, string(a.mime));
      results.push({
        file: rel,
        sha256: sha,
        analysis: await inspect(bytes, ext),
      });
    } catch (e) {
      results.push({ file: rel, error: String(e) });
    }
  }
  await json(out, {
    results,
    bytesRead: total,
    skipped: Math.max(0, array(doc.assets).length - 1000),
  });
});
