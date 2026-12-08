import path from "node:path";
import {
  array,
  destination,
  json,
  main,
  object,
  string,
  inventoryEntries,
  jsonArrayWriter,
} from "./io";
import { brief, endpoint } from "../src/core/urls";

export function summarize(doc: Record<string, unknown>) {
  const counts: Record<string, number> = Object.create(null),
    surfaces: Record<string, number> = Object.create(null);
  const pages = new Set<string>(),
    controls: unknown[] = [],
    network: unknown[] = [],
    interactions: unknown[] = [],
    diagnostics: unknown[] = [];
  for (const value of array(doc.records)) {
    const row = object(value),
      e = object(row.event ?? row.data),
      kind = string(e.kind) || "unknown";
    const identity = { tab: row.tab ?? object(doc.session).tab ?? null, frame: row.frame ?? row.frameId ?? null,
      document: row.document ?? null, target: e.targetSession ?? null, requestId: e.requestId ?? null, snapshot: e.group ?? null };
    counts[kind] = (counts[kind] ?? 0) + 1;
    const p = object(e.page ?? row.page);
    const raw = string(p.origin) + string(p.path);
    const page = endpoint(raw);
    if (page) pages.add(page.origin + page.path);
    if (kind === "surface") {
      const name = string(e.area);
      surfaces[name] = (surfaces[name] ?? 0) + 1;
    }
    if (kind === "dom" || kind === "dom-snapshot") {
      for (const entry of array(e.nodes ?? object(e.dom).nodes)) {
        const n = object(entry),
          attrs = object(n.attributes);
        if (
          n.role ||
          attrs.role ||
          ["a", "input", "button", "select", "textarea"].includes(string(n.tag))
        )
          controls.push({
            ...identity,
            record: row.id,
            frame: row.frame ?? row.frameId,
            document: row.document,
            id: n.id ?? n.index,
            tag: n.tag,
            role: n.role ?? attrs.role,
            name: brief(string(n.name ?? n.label)),
            state: n.state ?? null,
          });
      }
    }
    if (["network", "browser-network-event", "http"].includes(kind)) {
      const request = object(e.request),
        url = object(e.url ?? request.url);
      network.push({
        ...identity,
        record: row.id,
        source: row.source ?? e.source ?? e.transport,
        phase: e.phase,
        requestId: e.requestId,
        method: e.method ?? request.method,
        path: url.path,
        origin: url.origin,
        status: e.status ?? e.statusCode,
        responseBody: e.responseBody ?? null,
        requestBody: e.requestBody ?? null,
        bodyState: e.responseBodyState ?? "not-captured",
      });
    }
    if (kind === "interaction" || kind === "user-interaction") {
      const t = object(e.target);
      interactions.push({
        ...identity,
        record: row.id,
        at: row.at ?? row.time,
        frame: row.frame ?? row.frameId,
        action: e.action ?? e.event,
        tag: t.tag,
        name: brief(string(t.name ?? t.label)),
        state: t.state ?? null,
      });
    }
    if (kind === "diagnostic" || kind === "capture-diagnostic")
      diagnostics.push({ ...identity, record: row.id, code: e.code, count: e.count ?? 1,
        outcome: e.outcome ?? "loss",
        detail: e.detail ?? null, url: e.url ?? null, rawUrl: e.rawUrl ?? null,
        frameId: e.frameId ?? null, targetSession: e.targetSession ?? null,
        securityOrigin: e.securityOrigin ?? null, resourceType: e.resourceType ?? null });
  }
  return {
    pages: [...pages],
    controls,
    network,
    interactions,
    coverage: {
      counts,
      surfaces,
      losses:
        object(doc.session).losses ?? object(doc.session).diagnostics ?? {},
      diagnostics,
    },
  };
}
main(import.meta.url, async () => {
  const [, , input, dir] = process.argv;
  if (!input || !dir)
    throw Error("Usage: npm run analyze -- inventory.json OUTPUT_DIR");
  await destination(dir);
  const names = ["pages", "controls", "network", "interactions", "diagnostics"] as const;
  const writers = Object.fromEntries(names.map((name) => [name, jsonArrayWriter(path.join(dir, name + ".json"))])) as Record<typeof names[number], ReturnType<typeof jsonArrayWriter>>;
  const counts: Record<string, number> = Object.create(null), surfaces: Record<string, number> = Object.create(null);
  try {
    for await (const row of inventoryEntries(input, "records")) {
      const report = summarize({ records: [row] });
      for (const name of names) for (const entry of name === "diagnostics" ? report.coverage.diagnostics : report[name])
        await writers[name].write(entry);
      for (const [name, count] of Object.entries(report.coverage.counts)) counts[name] = (counts[name] ?? 0) + count;
      for (const [name, count] of Object.entries(report.coverage.surfaces)) surfaces[name] = (surfaces[name] ?? 0) + count;
    }
    for (const writer of Object.values(writers)) await writer.close();
    await json(path.join(dir, "coverage.json"), { counts, surfaces, diagnostics: "diagnostics.json", pagesMayRepeat: true });
  } catch (error) { for (const writer of Object.values(writers)) writer.abort(); throw error; }
});
