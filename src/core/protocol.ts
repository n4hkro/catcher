import * as v from "valibot";

export const FORMAT = "RAW_CAPTURE_V2" as const;
export const LIMITS = {
  events: 100_000,
  nodes: 14_000,
  chunk: 48,
  queue: 2_048,
  batch: 24,
  asset: 8 * 1024 * 1024,
  totalAssets: 128 * 1024 * 1024,
  files: 1_000,
} as const;
const text = (max = 240) => v.pipe(v.string(), v.maxLength(max));
const num = v.pipe(v.number(), v.finite());
const id = v.pipe(v.number(), v.integer(), v.minValue(0));
const maybe = <T extends v.GenericSchema>(schema: T) => v.nullable(schema);
const scalar = v.union([text(360), num, v.boolean(), v.null()]);
const props = v.pipe(
  v.record(text(64), scalar),
  v.check((o) => Object.keys(o).length <= 40),
);
const shortList = v.pipe(v.array(text(80)), v.maxLength(48));
export const endpointSchema = v.strictObject({
  origin: text(300),
  path: text(600),
  queryKeys: shortList,
  hashRoute: maybe(text(400)),
});
export type Endpoint = v.InferOutput<typeof endpointSchema>;
const zone = v.picklist(["document", "shadow", "template"]);
export const nodeSchema = v.strictObject({
  id,
  parent: maybe(id),
  zone,
  tag: text(80),
  role: maybe(text(80)),
  name: maybe(text()),
  attributes: props,
  state: props,
  link: maybe(endpointSchema),
});
export type InventoryNode = v.InferOutput<typeof nodeSchema>;
export const areas = [
  "document",
  "frame",
  "script",
  "stylesheet",
  "image",
  "font",
  "media",
  "track",
  "form",
  "table",
  "link",
  "template",
  "storage",
  "service-worker",
  "animation",
  "performance",
  "structured-data",
  "svg",
] as const;
export const evidenceSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("page"),
    reason: text(60),
    page: endpointSchema,
    title: text(),
    language: text(80),
    meta: props,
  }),
  v.strictObject({
    kind: v.literal("dom"),
    mode: v.picklist(["snapshot", "add", "update", "remove"]),
    group: text(80),
    nodes: v.pipe(v.array(nodeSchema), v.maxLength(LIMITS.chunk)),
    removed: v.pipe(v.array(id), v.maxLength(LIMITS.chunk)),
  }),
  v.strictObject({
    kind: v.literal("checkpoint"),
    group: text(80),
    count: id,
    complete: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("interaction"),
    action: v.picklist([
      "click",
      "change",
      "input",
      "focus",
      "blur",
      "submit",
      "key",
      "toggle",
      "scroll",
      "pointer-enter",
    ]),
    target: nodeSchema,
    key: maybe(text(24)),
  }),
  v.strictObject({
    kind: v.literal("surface"),
    area: v.picklist(areas),
    node: maybe(id),
    url: maybe(endpointSchema),
    meta: props,
  }),
  v.strictObject({
    kind: v.literal("resource"),
    url: endpointSchema,
    initiator: text(60),
    start: num,
    duration: num,
    transfer: num,
    encoded: num,
    decoded: num,
    protocol: text(40),
  }),
  v.strictObject({
    kind: v.literal("navigation"),
    phase: text(48),
    url: endpointSchema,
    parentFrame: maybe(num),
  }),
  v.strictObject({
    kind: v.literal("network"),
    phase: v.picklist([
      "request",
      "request-headers",
      "headers",
      "response",
      "redirect",
      "complete",
      "error",
    ]),
    requestId: text(100),
    method: text(32),
    resourceType: text(64),
    url: endpointSchema,
    status: maybe(num),
    fromCache: maybe(v.boolean()),
    redirect: maybe(endpointSchema),
    mime: maybe(text(120)),
    size: maybe(num),
    error: maybe(text(120)),
    headerNames: shortList,
  }),
  v.strictObject({
    kind: v.literal("asset"),
    url: endpointSchema,
    hash: text(64),
    mime: text(120),
    bytes: id,
  }),
  v.strictObject({ kind: v.literal("diagnostic"), code: text(80), count: id }),
]);
export type Evidence = v.InferOutput<typeof evidenceSchema>;
export type Props = InventoryNode["attributes"];
export type SurfaceArea = (typeof areas)[number];
export interface Sample {
  at: number;
  event: Evidence;
}
export type Source =
  | "document"
  | "webRequest"
  | "webNavigation"
  | "devtools"
  | "extension";
export interface SourceContext {
  source: Source;
  frame: number;
  document: string;
  page: Endpoint | null;
}
export interface StoredSample extends Sample, SourceContext {
  id?: number;
  session: string;
}
export interface Session {
  id: string;
  tab: number;
  origin: string;
  origins: string[];
  created: number;
  ended: number | null;
  status: "active" | "stopping" | "completed";
  staticContent: boolean;
  count: number;
  assetBytes: number;
  assetCount: number;
  losses: Record<string, number>;
}
export interface Asset {
  session: string;
  hash: string;
  mime: string;
  bytes: number;
  data: Blob;
}
export interface Batch {
  session: string;
  producer: string;
  sequence: number;
  items: Sample[];
}
const sample = v.strictObject({ at: num, event: evidenceSchema });
export const contentMessage = v.variant("type", [
  v.strictObject({ type: v.literal("hello") }),
  v.strictObject({
    type: v.literal("batch"),
    session: text(80),
    producer: text(80),
    sequence: id,
    items: v.pipe(v.array(sample), v.minLength(1), v.maxLength(LIMITS.batch)),
  }),
]);
export const adminMessage = v.variant("type", [
  v.strictObject({ type: v.literal("state") }),
  v.strictObject({
    type: v.literal("start"),
    tab: id,
    origin: text(300),
    staticContent: v.boolean(),
  }),
  v.strictObject({
    type: v.literal("allow"),
    session: text(80),
    origin: text(300),
  }),
  v.strictObject({ type: v.literal("stop"), session: text(80) }),
  v.strictObject({ type: v.literal("snapshot"), session: text(80) }),
  v.strictObject({ type: v.literal("delete"), session: text(80) }),
  v.strictObject({
    type: v.literal("asset-policy"),
    tab: id,
    origin: text(300),
  }),
  v.strictObject({
    type: v.literal("asset"),
    tab: id,
    session: text(80),
    url: text(8192),
    mime: text(120),
    encoding: v.picklist(["text", "base64"]),
    data: text(Math.ceil((LIMITS.asset * 4) / 3) + 4),
  }),
  v.strictObject({
    type: v.literal("asset-loss"),
    tab: id,
    session: text(80),
    code: v.picklist(["content-unavailable", "asset-size", "content-timeout"]),
  }),
]);
export type AdminMessage = v.InferOutput<typeof adminMessage>;
export type Reply<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: string };
export async function command<T>(message: AdminMessage): Promise<T> {
  const reply: Reply<T> | undefined = await chrome.runtime.sendMessage(message);
  if (!reply?.ok) throw new Error(reply?.error || "Əlavə cavab vermədi.");
  return reply.value;
}
