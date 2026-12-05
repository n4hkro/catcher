export interface OriginalSource {
  source: string;
  sourceRoot: string | null;
  section: number[];
  file: string | null;
  state: "embedded" | "not-embedded" | "limit" | "external-section";
  content: string | null;
}

/** Extract supplied originals only; source names never become filesystem paths. */
export function originalSources(input: unknown, hash: string, budget: number): OriginalSource[] {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid source map hash");
  const result: OriginalSource[] = [];
  let written = 0, visited = 0;
  function limit(section: number[]) {
    if (result.at(-1)?.source === "(source-map traversal limit)") return;
    result.push({ source: "(source-map traversal limit)", sourceRoot: null, section,
      file: null, state: "limit", content: null });
  }
  function walk(raw: unknown, section: number[], depth = 0) {
    if (!raw || typeof raw !== "object") return;
    if (depth > 16 || ++visited > 10_000) { limit(section); return; }
    const map = raw as Record<string, unknown>;
    if (map.version !== 3) return;
    if (Array.isArray(map.sections)) {
      for (const [i, item] of map.sections.entries()) {
        if (++visited > 10_000) { limit(section); break; }
        if (!item || typeof item !== "object") continue;
        if ("map" in item) walk(item.map, [...section, i], depth + 1);
        else if ("url" in item && typeof item.url === "string") result.push({ source: item.url,
          sourceRoot: null, section: [...section, i], file: null, content: null, state: "external-section" });
      }
      return;
    }
    if (!Array.isArray(map.sources)) return;
    const contents = Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
    for (const [i, source] of map.sources.entries()) {
      if (++visited > 10_000) { limit(section); break; }
      if (typeof source !== "string") continue;
      const content = typeof contents[i] === "string" ? contents[i] as string : null;
      const state = content === null ? "not-embedded" : written >= budget ? "limit" : "embedded";
      let file: string | null = null;
      if (state === "embedded") {
        let name = source.split(/[\\/]/).pop() || "source.txt";
        try { name = decodeURIComponent(name); } catch { /* preserve malformed escape as a literal */ }
        name = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64).replace(/[. ]+$/g, "") || "source.txt";
        file = `sources/${hash}/${written++}__${name}`;
      }
      result.push({ source, sourceRoot: typeof map.sourceRoot === "string" ? map.sourceRoot : null,
        section, file, state, content: state === "embedded" ? content : null });
    }
  }
  walk(input, []);
  return result;
}
