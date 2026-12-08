import { LIMITS, type Session } from "../core/protocol";
import { captureAllows } from "../core/capture-scope";
import { records } from "../storage/database";
import { textStream } from "./streams";

export async function coverage(session: Session) {
  const counts: Record<string, number> = Object.create(null),
    bodyStates: Record<string, number> = Object.create(null),
    artifactObservations: Record<string, number> = Object.create(null);
  const origins = new Set<string>(),
    documents = new Set<string>(), requestHeaders = new Set<string>(), responseHeaders = new Set<string>();
  const failedResources = new Map<string, {
    rawUrl: string; attempts: number; frameIds: Set<string>; targetSessions: Set<string>; errors: Set<string>;
  }>();
  let detailedResourceFailures = 0;
  const tabCounts = new Map<number, { records: number; exchanges: number; artifacts: number; diagnostics: number }>();
  let exchanges = 0,
    messages = 0,
    messageBodies = 0;
  for await (const row of records(session.id)) {
    const e = row.event;
    counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    const tab = row.tab ?? session.tab;
    const totals = tabCounts.get(tab) ?? { records: 0, exchanges: 0, artifacts: 0, diagnostics: 0 };
    totals.records++;
    if (e.kind === "http") totals.exchanges++;
    if (e.kind === "asset") totals.artifacts++;
    if (e.kind === "diagnostic") totals.diagnostics += e.count;
    tabCounts.set(tab, totals);
    if (e.kind === "asset") {
      const purpose = e.purpose ?? "resource";
      artifactObservations[purpose] = (artifactObservations[purpose] ?? 0) + 1;
    }
    if (row.document) documents.add(tab + ":" + row.document);
    if ("url" in e && e.url) origins.add(e.url.origin);
    if (e.kind === "http") {
      exchanges++;
      bodyStates[e.responseBodyState] =
        (bodyStates[e.responseBodyState] ?? 0) + 1;
    }
    if (e.kind === "http-headers")
      (e.phase === "request" ? requestHeaders : responseHeaders).add(e.requestId);
    if (e.kind === "diagnostic" && e.code === "renderer-resource-unavailable" && e.rawUrl) {
      detailedResourceFailures += e.count;
      let failure = failedResources.get(e.rawUrl);
      if (!failure) {
        failure = { rawUrl: e.rawUrl, attempts: 0, frameIds: new Set(), targetSessions: new Set(), errors: new Set() };
        failedResources.set(e.rawUrl, failure);
      }
      failure.attempts += e.count;
      if (e.frameId) failure.frameIds.add(e.frameId);
      if (e.targetSession) failure.targetSessions.add(e.targetSession);
      if (e.detail) failure.errors.add(e.detail);
    }
    if (e.kind === "stream" && e.action === "message") {
      messages++;
      if (e.body) messageBodies++;
    }
  }
  return {
    format: "CATCHER_COVERAGE_V1",
    session: session.id,
    mode: session.deepCapture ? "deep" : "inventory",
    scope: session.scope ?? "tab",
    tabs: (session.tabs?.length ? session.tabs : [{ id: session.tab, origin: session.origin }]).map((tab) => ({
      ...tab, ...tabCounts.get(tab.id),
    })),
    origins: [...origins]
      .sort()
      .map((origin) => ({
        origin,
        contentAllowed: captureAllows(session, origin),
      })),
    counts,
    artifactObservations,
    documents: documents.size,
    network: {
      exchanges,
      responseBodyStates: bodyStates,
      requestsWithExtraHeaders: requestHeaders.size,
      responsesWithExtraHeaders: responseHeaders.size,
      streamMessages: messages,
      storedStreamMessages: messageBodies,
    },
    rendererResources: {
      failedReadAttempts: session.losses["renderer-resource-unavailable"] ?? 0,
      detailedFailedReadAttempts: detailedResourceFailures,
      distinctFailedUrls: failedResources.size,
      failures: [...failedResources.values()].map((failure) => ({
        rawUrl: failure.rawUrl, attempts: failure.attempts,
        frameIds: [...failure.frameIds], targetSessions: [...failure.targetSessions], errors: [...failure.errors],
      })),
    },
    storedBytes: session.assetBytes,
    storedFiles: session.assetCount,
    limits: LIMITS,
    losses: session.losses,
    limitations: [
      "All-tabs sessions follow existing and newly opened HTTP/HTTPS tabs in every accessible window. Browser-internal, protected and opaque documents cannot be fully observed. New tab attachment is asynchronous: traffic and script execution before debugger attachment may be missing, while browser metadata and renderer recovery may still be available. Tab lifecycle, attachment failures and source tab IDs are retained; closing a tab does not end the session. Limits apply to the shared session unless stated otherwise.",
      "Only observed states and browser-held resources are included. Renderer resource recovery may include resources loaded before the session, without their historical HTTP headers/timing. Reload after starting to capture full initial HTTP exchanges.",
      "HTTP bodies and DOM snapshot documents are restricted to allowed origins; MHTML and screenshots represent the loaded page and may include its visible frames/resources. See origins for additional permissions.",
      "Inherited about:blank/about:srcdoc and blob frame documents require an allowed browser-reported security origin. Opaque sandboxed, unknown and disallowed frames stay excluded; their frame IDs, URLs, origins and rejection reasons are diagnostic records. MHTML is skipped when an excluded frame is present or the frame tree cannot be verified.",
      "Renderer failedReadAttempts counts failed recovery attempts, including retries across snapshots, not distinct missing files. After a renderer miss, unchanged same-origin documents without a controlling service worker can read the HTTP cache with only-if-cached and no redirect/network fallback. Recovered artifacts carry source:http-cache-fallback: they are cache representations, possibly stale, not proof of the current renderer bytes. distinctFailedUrls covers only failures with recorded URLs; legacy sessions can have counters without detailed diagnostics. Failed reads do not prove that every representation of that URL is absent.",
      "Browser-decoded bodies are preserved, not TLS traffic or original compressed wire bytes. Cache eviction, detach and size limits can make bodies unavailable.",
      "DOM snapshots include rendered text, form state, flattened shadow trees and selected computed styles. MHTML and screenshots are captured representations, not a complete application replay engine.",
      "CDP can omit multipart upload file bytes. IndexedDB readonly snapshots retain schemas and typed records within storage budgets; complete:false and Truncated markers identify gaps. CacheStorage response bodies and pagination are bounded; evicted or opaque content may be unavailable.",
      "site/files contains unmodified captured representations with URL and version mappings in site/manifest.jsonl. It does not rewrite URLs or recreate server behavior.",
      "Storage snapshots include cookies applicable to observed allowed frame URLs and bounded read-only origin-private filesystem paths and file bytes. Locked files, storage buckets and unsupported/opaque origins may be unavailable. Snapshots across databases, files and caches are not one atomic application state. Shared/service-worker internals are not exhaustively captured.",
      "Live WebSocket and named SSE messages are retained individually. Fetch/XHR/EventSource response streams preserve observed bytes including the initial buffer; unfinished/failed or truncated bodies are partial. Older browsers may only provide completed response bodies. Renderer buffers are used because Chromium 159 durable messages omit initial stream bytes; cross-process navigation can evict completed bodies before retrieval.",
      "Canvas PNGs and DOM-referenced blob/data URLs are bounded snapshots. Native observers also retain newly created Blob object URLs and literal WebGL GLSL/WebGPU WGSL sources, including revoked/unreferenced Blobs within budgets. Reload after starting for early page creations. Existing/revoked resources, transferred OffscreenCanvas, tainted canvas, GPU commands, textures and buffers may be unavailable.",
      "Runtime graphs inspect selected own application globals and global lexical bindings in permitted default contexts. They skip getters, proxies, binary views, store methods, toJSON, closures and module lexical environments; explicit markers and complete:false identify data gaps. Event listener snapshots link registered callbacks to target sessions, script IDs and backend node IDs, without enumerating every framework dispatch target.",
      "ExtraInfo headers are separate linked observations and are joined into HAR/WARC at export. HAR retains the browser representation status plus wireStatus when available (for example a cached representation with a 304 validation). Missing, cached, unfinished or budget-limited extra headers may remain provisional.",
      "Native observers temporarily wrap object-URL, shader creation and Storage setItem/removeItem/clear methods in every attached tab during deep capture. Storage changes retain primitive arguments after successful calls; direct property assignment/deletion, unattached contexts, earlier changes and object argument coercions are not observed live. Bounded isolated storage snapshots remain available. chrome.debugger does not expose DOMStorage. Normal stop restores owned descriptors and drains pending reads. An expiring 30-second lease deactivates surviving wrappers after debugger loss. Worker network is enabled before resume; native worker hooks are installed just after resume because pre-resume evaluation crashes Chromium 159, so the earliest worker creations may be missed.",
      "Explicitly declared JavaScript/CSS source maps on allowed origins are retrieved once with bounded GETs; inline maps are decoded locally. Redirects, guessed map URLs and external sourceRoot references are not fetched. Original sources are present only when supplied by the map.",
      "Server source code, server databases, unvisited routes, unrequested media segments, decrypted DRM media and arbitrary WebRTC traffic cannot be recovered by this extension.",
    ],
  };
}

export function artifactIndex(session: Session) {
  async function* lines() {
    for await (const row of records(session.id)) {
      if (row.event.kind !== "asset") continue;
      yield JSON.stringify({
        at: row.at,
        source: row.source,
        tab: row.tab ?? session.tab,
        document: row.document,
        ...row.event,
        file: "assets/" + row.event.hash,
      }) + "\n";
    }
  }
  return textStream(lines());
}
export function streamHistory(session: Session) {
  async function* lines() {
    for await (const row of records(session.id))
      if (row.event.kind === "stream") yield JSON.stringify(row) + "\n";
  }
  return textStream(lines());
}
