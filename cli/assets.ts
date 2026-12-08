import path from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { fork } from "node:child_process";
import { fileTypeFromBuffer } from "file-type";
import {
  array,
  contained,
  file,
  inventoryEntries,
  jsonArrayWriter,
  json,
  main,
  object,
  string,
} from "./io";
import { brief, representationExtension } from "../src/core/urls";
const MAX = 32 * 1024 * 1024;
export async function assertOfficeArchiveBudget(
  entries: AsyncIterable<{ uncompressedSize: unknown; encrypted?: boolean }>,
) {
  let expanded = 0,
    count = 0;
  for await (const entry of entries) {
    const size = entry.uncompressedSize;
    // Missing, non-numeric or non-finite ZIP sizes cannot be bounded safely.
    // Refuse the archive before a library parser expands an untrusted payload.
    if (
      ++count > 2000 ||
      typeof size !== "number" ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      (expanded += size) > 64 * 1024 * 1024 ||
      entry.encrypted
    )
      throw Error("Office archive exceeds processing budget");
  }
}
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
    const { FlattenMap, decodedMappings } = await import(
      "@jridgewell/trace-mapping"
    );
    const m = new FlattenMap(text());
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
      properties = new Set<string>(),
      selectors = new Set<string>(),
      colors = new Set<string>(),
      fonts = new Set<string>();
    css.walk(ast, (n) => {
      if (n.type === "Url") urls.add(n.value);
      if (n.type === "Atrule") rules.add(n.name);
      if (n.type === "Rule") {
        const selector = css.generate(n.prelude).trim();
        if (selector && selectors.size < 10000) selectors.add(selector);
      }
      if (n.type === "Declaration") {
        properties.add(n.property);
        const value = css.generate(n.value);
        if (/(?:color|fill|stroke|shadow)/i.test(n.property)) {
          for (const match of value.matchAll(
            /(?:#[\da-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\))/gi,
          ))
            if (colors.size < 10000) colors.add(match[0]!);
        }
        if (["font", "font-family"].includes(n.property.toLowerCase())) {
          const match = css.lexer.matchProperty(n.property, n.value);
          let family: string[] = [];
          const saveFamily = () => {
            const name = family.join(" ");
            if (name && fonts.size < 1000) fonts.add(name);
            family = [];
          };
          css.walk(n.value, (part) => {
            if (part.type === "Operator" && part.value === ",") saveFamily();
            else if ((part.type === "String" || part.type === "Identifier") &&
              match.isProperty(part, "font-family"))
              family.push(part.type === "String" ? part.value : css.ident.decode(part.name));
          });
          saveFamily();
        }
      }
    });
    return {
      urls: [...urls],
      atRules: [...rules],
      properties: [...properties],
      selectors: [...selectors],
      colors: [...colors],
      fontFamilies: [...fonts],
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
      const metadata = Object.fromEntries(
        Array.from(d.querySelectorAll("meta[name],meta[property]"))
          .slice(0, 500)
          .map((e) => [
            e.getAttribute("name") ?? e.getAttribute("property"),
            brief(e.getAttribute("content"), 1000),
          ])
          .filter(([key]) => !!key),
      );
      const structuredData = Array.from(
        d.querySelectorAll('script[type="application/ld+json"]'),
      )
        .slice(0, 100)
        .flatMap((e) => {
          try {
            const value: unknown = JSON.parse(e.textContent ?? "");
            return (Array.isArray(value) ? value : [value]).slice(0, 100);
          } catch {
            return [];
          }
        })
        .map((value) => schema(value))
        .slice(0, 100);
      return {
        tags,
        headings: Array.from(d.querySelectorAll("h1,h2,h3"))
          .slice(0, 1000)
          .map((e) => brief(e.textContent)),
        templates: d.querySelectorAll("template").length,
        links: Array.from(d.querySelectorAll("a[href],link[href]"))
          .slice(0, 2000)
          .map((e) => e.getAttribute("href"))
          .filter((value): value is string => !!value),
        forms: Array.from(d.querySelectorAll("form"))
          .slice(0, 500)
          .map((form) => ({
            action: form.getAttribute("action"),
            method: (form.getAttribute("method") ?? "get").toLowerCase(),
            controls: form.querySelectorAll("input,select,textarea,button")
              .length,
          })),
        metadata,
        structuredData,
        svg: ext === "svg"
          ? {
              ids: Array.from(d.querySelectorAll("[id]"))
                .slice(0, 2000)
                .map((e) => e.id),
              references: Array.from(d.querySelectorAll("[href],use"))
                .slice(0, 2000)
                .map((e) => e.getAttribute("href") ?? e.getAttribute("xlink:href"))
                .filter((value): value is string => !!value),
            }
          : undefined,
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
  if (ext === "ndjson") {
    const rows: unknown[] = [];
    let invalid = 0;
    for (const line of text().split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (rows.length >= 10000) break;
      try {
        rows.push(JSON.parse(line));
      } catch {
        invalid++;
      }
    }
    return {
      rows: rows.length,
      invalid,
      truncated: rows.length >= 10000,
      schemas: rows.slice(0, 20).map((row) => schema(row)),
    };
  }
  if (ext === "cbor") {
    const { decodeMultiple } = await import("cbor-x");
    const values: unknown[] = [];
    let parseError: string | null = null;
    try {
      decodeMultiple(bytes, (value: unknown) => {
        values.push(value);
        return values.length < 1000;
      });
    } catch (error) {
      parseError = String(error).slice(0, 360);
    }
    return {
      values: values.length,
      truncated: values.length >= 1000,
      schemas: values.slice(0, 20).map((value) => schema(value)),
      complete: parseError === null,
      ...(parseError ? { error: parseError } : {}),
    };
  }
  if (ext === "m3u8") {
    const { Parser } = await import("m3u8-parser");
    const parser = new Parser();
    parser.push(text());
    parser.end();
    const manifest = object(parser.manifest);
    const segments = array(manifest.segments).slice(0, 10000).map((segment) => {
      const value = object(segment);
      return {
        uri: string(value.uri),
        duration: value.duration ?? null,
        title: string(value.title),
        timeline: value.timeline ?? null,
        byterange: value.byterange ?? null,
        key: value.key ? schema(value.key) : null,
      };
    });
    const playlists = array(manifest.playlists).slice(0, 1000).map((playlist) => {
      const value = object(playlist);
      return {
        uri: string(value.uri),
        resolvedUri: string(value.resolvedUri),
        attributes: schema(value.attributes),
      };
    });
    return {
      version: manifest.version ?? null,
      targetDuration: manifest.targetDuration ?? null,
      mediaSequence: manifest.mediaSequence ?? null,
      playlistType: manifest.playlistType ?? null,
      endList: manifest.endList === true,
      segmentCount: array(manifest.segments).length,
      segments,
      playlistCount: array(manifest.playlists).length,
      playlists,
      mediaGroups: schema(manifest.mediaGroups ?? {}),
      contentProtection: schema(manifest.contentProtection ?? {}),
    };
  }
  if (ext === "mpd") {
    const { parse: parseMpd } = await import("mpd-parser");
    const manifest = object(
      parseMpd(text(), { manifestUri: "https://asset.invalid/manifest.mpd" }),
    );
    const playlists = array(manifest.playlists).slice(0, 1000).map((playlist) => {
      const value = object(playlist), attributes = object(value.attributes);
      return {
        uri: string(value.uri),
        resolvedUri: string(value.resolvedUri),
        attributes: {
          id: attributes.id ?? attributes.NAME ?? null,
          bandwidth: attributes.bandwidth ?? attributes.BANDWIDTH ?? null,
          codecs: attributes.codecs ?? attributes.CODECS ?? null,
          mimeType: attributes.mimeType ?? null,
          width: attributes.width ?? null,
          height: attributes.height ?? null,
        },
        segmentCount: array(value.segments).length,
      };
    });
    return {
      duration: manifest.duration ?? null,
      endList: manifest.endList === true,
      playlistCount: array(manifest.playlists).length,
      playlists,
      locations: array(manifest.locations).slice(0, 100),
    };
  }
  if (ext === "ics") {
    const ical = (await import("ical.js")).default;
    const component = new ical.Component(ical.parse(text()));
    const events = component
      .getAllSubcomponents("vevent")
      .slice(0, 10000)
      .map((entry) => {
        const event = new ical.Event(entry);
        return {
          uid: event.uid ?? null,
          summary: event.summary ?? null,
          description: event.description ?? null,
          start: event.startDate?.toString() ?? null,
          end: event.endDate?.toString() ?? null,
          recurrence: entry
            .getAllProperties("rrule")
            .slice(0, 32)
            .map((rule) => String(rule.getFirstValue())),
        };
      });
    return {
      events: events.length,
      timezones: component.getAllSubcomponents("vtimezone").length,
      items: events,
    };
  }
  if (ext === "rss") {
    const Parser = (await import("rss-parser")).default;
    const feed = await new Parser().parseString(text());
    return {
      title: feed.title ?? null,
      description: feed.description ?? null,
      link: feed.link ?? null,
      feedUrl: feed.feedUrl ?? null,
      items: feed.items.slice(0, 10000).map((item) => ({
        guid: item.guid ?? null,
        title: item.title ?? null,
        link: item.link ?? null,
        pubDate: item.pubDate ?? null,
        isoDate: item.isoDate ?? null,
        categories: item.categories ?? [],
        enclosure: item.enclosure ?? null,
      })),
    };
  }
  if (["json", "webmanifest", "gltf", "geojson"].includes(ext)) {
    const data = JSON.parse(text()) as Record<string, unknown>,
      o = object(data);
    let gltf: Record<string, unknown> | undefined;
    if (ext === "gltf") {
      try {
        const { NodeIO } = await import("@gltf-transform/core");
        const io = new NodeIO().setStrictResources(false);
        const document = await io.readJSON(
          {
            json: data,
            resources: {},
          } as unknown as Parameters<typeof io.readJSON>[0],
        );
        const root = document.getRoot();
        gltf = {
          nodes: root.listNodes().length,
          meshes: root.listMeshes().length,
          materials: root.listMaterials().length,
          textures: root.listTextures().length,
          animations: root.listAnimations().length,
          skins: root.listSkins().length,
          scenes: root.listScenes().length,
        };
      } catch (error) {
        gltf = { parserError: String(error).slice(0, 360) };
      }
    }
    return {
      schema: schema(data),
      manifest:
        ext === "webmanifest"
          ? { name: o.name, display: o.display, icons: array(o.icons).length }
          : undefined,
      scenes: ext === "gltf" ? array(o.scenes).length : undefined,
      gltf,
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
    try {
      await assertOfficeArchiveBudget(reader.getEntriesGenerator());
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
  if (ext === "glb") {
    try {
      const { NodeIO } = await import("@gltf-transform/core");
      const document = await new NodeIO()
        .setStrictResources(false)
        .readBinary(Uint8Array.from(bytes));
      const root = document.getRoot();
      return {
        magic: bytes.subarray(0, 4).toString("ascii"),
        version: bytes.readUInt32LE(4),
        length: bytes.readUInt32LE(8),
        nodes: root.listNodes().length,
        meshes: root.listMeshes().length,
        materials: root.listMaterials().length,
        textures: root.listTextures().length,
        animations: root.listAnimations().length,
        skins: root.listSkins().length,
        scenes: root.listScenes().length,
      };
    } catch (error) {
      return {
        magic: bytes.subarray(0, 4).toString("ascii"),
        version: bytes.length >= 8 ? bytes.readUInt32LE(4) : null,
        length: bytes.length >= 12 ? bytes.readUInt32LE(8) : null,
        parserError: String(error).slice(0, 360),
      };
    }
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
      analysis: await inspectFile(input, path.extname(input).slice(1)),
    });
    return;
  }
  const output = jsonArrayWriter(out);
  let total = 0, count = 0;
  try {
    for await (const a of inventoryEntries(input, "assets")) {
      const rel = string(a.filePath), hash = string(a.hash);
      try {
        const filename = await contained(arg!, rel.replace(/^assets\//, ""));
        const digest = createHash("sha256");
        let bytes = 0;
        for await (const chunk of createReadStream(filename)) { digest.update(chunk); bytes += chunk.length; }
        total += bytes;
        const sha = digest.digest("hex");
        if (hash && hash !== sha) throw Error("Content hash mismatch");
        const hint = string(a.originalUrl) || rel;
        const ext = a.purpose === "source-map" ? "map" : representationExtension(new URL(hint, "https://asset.invalid").href, string(a.mime));
        await output.write({ file: rel, sha256: sha, bytes,
          analysis: bytes > MAX ? { status: "parser-budget", originalPreserved: true, maxBytes: MAX } : await inspectFile(filename, ext) });
      } catch (e) { await output.write({ file: rel, error: String(e) }); }
      count++;
    }
    await output.close();
    console.log(JSON.stringify({ records: count, bytesRead: total, output: out, format: "JSON array; no session count/byte ceiling" }));
  } catch (error) { output.abort(); throw error; }
});

export async function inspectFile(filename: string, extension: string): Promise<unknown> {
  if ((await stat(filename)).size > MAX) throw Error("Parser input exceeds 32 MiB; original file is retained");
  return new Promise((resolve, reject) => {
    const child = fork(new URL("./parser-worker.ts", import.meta.url), [filename, extension],
      { execArgv: ["--max-old-space-size=256", "--import", "tsx"], stdio: ["ignore", "ignore", "pipe", "ipc"] });
    const timer = setTimeout(() => { child.kill(); reject(Error("Parser exceeded 20 second CPU/wall-time budget")); }, 20_000);
    child.once("message", (message: { ok?: boolean; value?: unknown; error?: string }) => {
      clearTimeout(timer); child.kill();
      if (message.ok) resolve(message.value); else reject(Error(message.error || "Parser failed"));
    });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); if (code !== 0) reject(Error("Parser process exited: " + code)); });
  });
}
