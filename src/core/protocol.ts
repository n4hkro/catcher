import * as v from "valibot";

export const FORMAT = "CATCHER" as const;
export const VERSION = "2.7.1" as const;
export const STORAGE_VERSION = 2;
export const EXPORT_VERSION = 2;
export const LIMITS = {
  nodes: 14_000,
  chunk: 48,
  queue: 2_048,
  batch: 24,
  asset: 8 * 1024 * 1024,
  pageArchive: 64 * 1024 * 1024,
  screenshot: 16 * 1024 * 1024,
  sourceRegistry: 1_000,
  cdpBuffer: 2 * 1024 * 1024,
  cdpGlobalBuffer: 128 * 1024 * 1024,
  storageChunk: 256 * 1024,
  storageTasks: 256,
  requests: 2_048,
  captureTasks: 64,
  stream: 1024 * 1024,
  storageBytes: 4 * 1024 * 1024,
  storageValue: 1024 * 1024,
  storageRecords: 5_000,
  cacheEntries: 1_000,
  resourceEntries: 1_000,
  responseStreams: 32,
  responseStreamBytes: 16 * 1024 * 1024,
  responseStreamChunks: 8_192,
  fileSystemEntries: 1_000,
  generatedBytes: 4 * 1024 * 1024,
  sourceMaps: 128,
  sourceFiles: 5_000,
  runtimeObjects: 512,
  runtimeProperties: 8_192,
  runtimeDepth: 8,
  nativeFiles: 128,
  nativeBytes: 8 * 1024 * 1024,
  listeners: 4_096,
  extraHeaderBytes: 8 * 1024 * 1024,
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
const hash = maybe(text(64));
const headers = v.pipe(
  v.array(v.strictObject({ name: text(256), value: text(8192) })),
  v.maxLength(128),
);
const bodyState = v.picklist([
  "captured",
  "empty",
  "unavailable",
  "oversize",
  "budget",
  "redirect",
  "failed",
  "pending",
  "partial",
]);
export const artifactPurposes = [
  "resource",
  "request",
  "response",
  "cache-response",
  "stream",
  "dom",
  "accessibility",
  "stylesheet",
  "script",
  "storage",
  "console",
  "mhtml",
  "screenshot",
  "opfs-file",
  "canvas",
  "embedded-resource",
  "source-map",
  "runtime",
  "listeners",
  "shader",
] as const;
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
  previous: v.optional(maybe(id)),
  text: v.optional(maybe(text(360))),
  description: v.optional(maybe(text(360))),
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
    kind: v.literal("transport"), transport: v.picklist(["webtransport", "webrtc-data"]),
    action: v.picklist(["created", "connected", "closed", "sent"]),
    connectionId: text(240), target: text(120), url: maybe(endpointSchema),
    rawUrl: v.optional(text(8192)), bytes: v.optional(id), payload: v.literal("not-observed"),
  }),
  v.strictObject({
    kind: v.literal("tab"),
    action: v.picklist(["opened", "attached", "navigated", "closed", "unavailable"]),
    tabId: id,
    openerTabId: v.optional(id),
    url: maybe(endpointSchema),
    detail: v.optional(text(360)),
  }),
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
    rawUrl: v.optional(text(8192)),
    originalUrl: v.optional(text(8192)),
    purpose: v.optional(v.picklist(artifactPurposes)),
    requestId: v.optional(text(240)),
    label: v.optional(text(240)),
    complete: v.optional(v.boolean()),
    observedBytes: v.optional(id),
  }),
  v.strictObject({
    kind: v.literal("http"),
    requestId: text(240),
    url: endpointSchema,
    rawUrl: text(8192),
    method: text(32),
    resourceType: text(64),
    frameId: text(120),
    requestHeaders: headers,
    responseHeaders: headers,
    status: maybe(num),
    statusText: text(240),
    protocol: text(40),
    mime: text(120),
    requestBody: hash,
    responseBody: hash,
    requestBodyEncoding: v.optional(maybe(v.picklist(["utf8", "binary"]))),
    responseBodyEncoding: v.optional(maybe(v.picklist(["utf8", "binary"]))),
    requestBodyState: bodyState,
    responseBodyState: bodyState,
    started: num,
    duration: num,
    encoded: maybe(num),
    decoded: maybe(num),
    fromCache: v.boolean(),
    fromServiceWorker: v.boolean(),
    timing: props,
    initiator: text(8192),
    error: maybe(text(360)),
  }),
  v.strictObject({
    kind: v.literal("http-headers"),
    requestId: text(240),
    url: endpointSchema,
    rawUrl: text(8192),
    phase: v.picklist(["request", "response"]),
    headers,
    status: maybe(num),
  }),
  v.strictObject({
    kind: v.literal("stream"),
    requestId: text(240),
    transport: v.picklist(["websocket", "eventsource"]),
    action: v.picklist(["open", "message", "close", "error"]),
    direction: v.picklist(["sent", "received", "none"]),
    url: endpointSchema,
    rawUrl: text(8192),
    opcode: maybe(num),
    name: text(240),
    eventId: text(240),
    body: hash,
    bytes: id,
    complete: v.boolean(),
    sequence: id,
  }),
  v.strictObject({
    kind: v.literal("diagnostic"),
    outcome: v.optional(v.picklist(["loss", "partial", "recovered", "not-supported", "not-permitted", "skipped", "info"])),
    code: text(80),
    count: id,
    detail: v.optional(text(360)),
    url: v.optional(maybe(endpointSchema)),
    rawUrl: v.optional(text(8192)),
    frameId: v.optional(text(120)),
    targetSession: v.optional(text(120)),
    securityOrigin: v.optional(text(300)),
    resourceType: v.optional(text(64)),
  }),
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
  | "debugger"
  | "extension";
export type HttpExchange = Extract<Evidence, { kind: "http" }>;
export type StreamMessage = Extract<Evidence, { kind: "stream" }>;
export type ArtifactPurpose = (typeof artifactPurposes)[number];
export interface SourceContext {
  source: Source;
  tab?: number;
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
  scope?: "tab" | "all-tabs";
  tabs?: Array<{
    id: number;
    origin: string;
    title?: string;
    window?: number;
    opened: number;
    closed?: number;
    status: "starting" | "waiting" | "capturing" | "unavailable" | "closed" | "completed";
    error?: string;
  }>;
  origin: string;
  origins: string[];
  created: number;
  ended: number | null;
  status: "active" | "stopping" | "completed";
  staticContent: boolean;
  deepCapture?: boolean;
  count: number;
  assetBytes: number;
  assetCount: number;
  pendingBytes?: number;
  policy?: CapturePolicy;
  stopReason?: "duration" | "content-budget";
  deleteRequested?: number;
  deletion?: { phase: "events" | "receipts" | "assets" | "journal"; records: number; files: number; error?: string };
  losses: Record<string, number>;
  diagnostics?: Record<string, number>;
}
// null/absent means no session threshold. Zero is invalid, never "unlimited".
const positiveBudget = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(Number.MAX_SAFE_INTEGER));
export const capturePolicySchema = v.strictObject({
  maxDurationMs: v.optional(v.nullable(positiveBudget), null),
  maxBytes: v.optional(v.nullable(positiveBudget), null),
  largeResponses: v.optional(v.picklist(["stream", "bounded"]), "stream"),
});
export type CapturePolicy = v.InferOutput<typeof capturePolicySchema>;
export interface Asset {
  session: string;
  hash: string;
  mime: string;
  bytes: number;
  data?: Blob | Uint8Array<ArrayBuffer>;
  chunkId?: string;
  chunks?: number;
  complete?: boolean;
  originalUrl?: string;
  purpose?: ArtifactPurpose;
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
  v.strictObject({ type: v.literal("state"), includeObservedOrigins: v.optional(v.boolean(), true) }),
  v.strictObject({
    type: v.literal("start"),
    tab: id,
    origin: text(300),
    staticContent: v.boolean(),
    deepCapture: v.optional(v.boolean(), false),
    scope: v.optional(v.picklist(["tab", "all-tabs"]), "tab"),
    policy: v.optional(capturePolicySchema),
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
export async function command<T>(message: v.InferInput<typeof adminMessage>): Promise<T> {
  const reply: Reply<T> | undefined = await chrome.runtime.sendMessage(message);
  if (!reply?.ok) throw new Error(reply?.error || "Əlavə cavab vermədi.");
  return reply.value;
}
