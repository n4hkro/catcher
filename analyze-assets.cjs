#!/usr/bin/env node
"use strict";
// Offline, bounded string search only. Never imports or executes captured code.
const fs = require("node:fs/promises");
const path = require("node:path");

const [inventoryPath, assetsDir, outputPath = "asset-clues.json"] = process.argv.slice(2);
if (!inventoryPath || !assetsDir) {
  console.error("Usage: node analyze-assets.cjs avis_raw_inventory.json extracted/assets [asset-clues.json]");
  process.exit(2);
}
const MAX_FILE = 32 * 1024 * 1024;
const MAX_TOTAL = 256 * 1024 * 1024;
const MAX_CLUES = 20000;
const MAX_EVIDENCE = 10;
function redact(value) {
  return value.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig, "{uuid}")
    .replace(/\b[0-9]{7,}\b/g, "{number}")
    .replace(/\b[A-Za-z0-9_-]{18,}\b/g, "{opaque-id}");
}
(async () => {
  const inventory = JSON.parse(await fs.readFile(inventoryPath, "utf8"));
  if (!Array.isArray(inventory.assets)) throw Error("inventory.assets[] is required");
  const root = await fs.realpath(assetsDir);
  const clues = new Map(), skipped = [];
  let bytesRead = 0, filesRead = 0, truncated = inventory.assets.length > 1000;
  function scan(text, file, source) {
    // A leading quote excludes arbitrary prose, template interpolation and concatenations.
    // Captured query strings and fragments are never included in output.
    const re = /["'`]((?:\/api\/|\/member\/)[A-Za-z0-9_./{}:$%~+-]{1,300})(?:\?[^"'`\s]*)?["'`]/g;
    for (const match of text.matchAll(re)) {
      const value = redact(match[1]);
      const kind = value.startsWith("/api/") ? "api-path-literal" : "member-route-literal";
      const key = kind + " " + value;
      if (!clues.has(key)) {
        if (clues.size >= MAX_CLUES) { truncated = true; continue; }
        clues.set(key, { kind, value, occurrences: 0, evidence: [] });
      }
      const item = clues.get(key); item.occurrences++;
      if (item.evidence.length < MAX_EVIDENCE) item.evidence.push({ assetFilePath: file, sourceMapSource: source, characterOffset: match.index });
    }
  }
  for (const asset of inventory.assets.slice(0, 1000)) {
    const file = asset.filePath;
    const mime = String(asset.mime || "").toLowerCase();
    if (typeof file !== "string" || !(/javascript|ecmascript|text\/css|application\/json/.test(mime) || (/^(?:text\/plain|application\/octet-stream)$/.test(mime) && /\.(?:m?js|cjs|css|map|json)$/i.test(file)))) continue;
    try {
      const candidate = await fs.realpath(path.resolve(root, file));
      if (!candidate.startsWith(root + path.sep)) throw Error("path outside assets directory");
      const stat = await fs.stat(candidate);
      if (!stat.isFile() || stat.size > MAX_FILE || bytesRead + stat.size > MAX_TOTAL) throw Error("file or total size limit");
      const text = await fs.readFile(candidate, "utf8");
      bytesRead += stat.size; filesRead++;
      scan(text, file, null);
      if (/\.map$/i.test(file)) {
        try {
          const map = JSON.parse(text);
          if (Array.isArray(map.sourcesContent)) {
            for (let i = 0; i < map.sourcesContent.length; i++) {
              const content = map.sourcesContent[i];
              if (typeof content === "string") scan(content, file, typeof map.sources?.[i] === "string" ? map.sources[i].slice(0, 500) : null);
            }
          }
        } catch { skipped.push({ filePath: file, reason: "source map JSON could not be parsed" }); }
      }
    } catch (e) { skipped.push({ filePath: file, reason: String(e.message || e) }); }
  }
  const result = {
    format: "AVIS_ASSET_CLUES_V1",
    note: "Static string matches, not proof of an executed route, endpoint, method, or current deployment. Query values omitted. Dynamically composed paths and other prefixes are missed. Review source filenames and paths for sensitive data.",
    limits: { maxFileBytes: MAX_FILE, maxTotalBytes: MAX_TOTAL, maxClues: MAX_CLUES, maxEvidencePerClue: MAX_EVIDENCE },
    filesRead, bytesRead, truncated, skipped,
    clues: [...clues.values()].sort((a, b) => a.value.localeCompare(b.value))
  };
  await fs.writeFile(outputPath, JSON.stringify(result, null, 2) + "\n");
  console.log(`Scanned ${filesRead} assets; ${result.clues.length} distinct unverified clues; ${skipped.length} skipped. Output: ${outputPath}`);
})().catch(e => { console.error("Asset analysis failed: " + (e.stack || e)); process.exitCode = 1; });
