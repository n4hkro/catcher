import { LIMITS, type Session } from "../core/protocol";
import { allowedOrigin } from "../core/urls";
import { records } from "../storage/database";
import { textStream } from "./streams";

export async function coverage(session: Session) {
  const counts: Record<string, number> = Object.create(null),
    bodyStates: Record<string, number> = Object.create(null),
    artifactObservations: Record<string, number> = Object.create(null);
  const origins = new Set<string>(),
    documents = new Set<string>();
  let exchanges = 0,
    messages = 0,
    messageBodies = 0;
  for await (const row of records(session.id)) {
    const e = row.event;
    counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    if (e.kind === "asset") {
      const purpose = e.purpose ?? "resource";
      artifactObservations[purpose] = (artifactObservations[purpose] ?? 0) + 1;
    }
    if (row.document) documents.add(row.document);
    if ("url" in e && e.url) origins.add(e.url.origin);
    if (e.kind === "http") {
      exchanges++;
      bodyStates[e.responseBodyState] =
        (bodyStates[e.responseBodyState] ?? 0) + 1;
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
    origins: [...origins]
      .sort()
      .map((origin) => ({
        origin,
        contentAllowed: allowedOrigin(session.origins, origin),
      })),
    counts,
    artifactObservations,
    documents: documents.size,
    network: {
      exchanges,
      responseBodyStates: bodyStates,
      streamMessages: messages,
      storedStreamMessages: messageBodies,
    },
    storedBytes: session.assetBytes,
    storedFiles: session.assetCount,
    limits: LIMITS,
    losses: session.losses,
    limitations: [
      "Only observed states and browser-held resources are included. Renderer resource recovery may include resources loaded before the session, without their historical HTTP headers/timing. Reload after starting to capture full initial HTTP exchanges.",
      "HTTP bodies and DOM snapshot documents are restricted to allowed origins; MHTML and screenshots represent the loaded page and may include its visible frames/resources. See origins for additional permissions.",
      "Browser-decoded bodies are preserved, not TLS traffic or original compressed wire bytes. Cache eviction, detach and size limits can make bodies unavailable.",
      "DOM snapshots include rendered text, form state, flattened shadow trees and selected computed styles. MHTML and screenshots are captured representations, not a complete application replay engine.",
      "CDP can omit multipart upload file bytes. IndexedDB readonly snapshots retain schemas and typed records within storage budgets; complete:false and Truncated markers identify gaps. CacheStorage response bodies and pagination are bounded; evicted or opaque content may be unavailable.",
      "site/files contains unmodified captured representations with URL and version mappings in site/manifest.jsonl. It does not rewrite URLs or recreate server behavior.",
      "Storage snapshots include cookies applicable to observed allowed frame URLs and bounded read-only origin-private filesystem paths and file bytes. Locked files, storage buckets and unsupported/opaque origins may be unavailable. Snapshots across databases, files and caches are not one atomic application state. Shared/service-worker internals are not exhaustively captured.",
      "Live WebSocket and named SSE messages are retained individually. Fetch/XHR/EventSource response streams preserve observed bytes including the initial buffer; unfinished/failed or truncated bodies are partial. Older browsers may only provide completed response bodies. Renderer buffers are used because Chromium 159 durable messages omit initial stream bytes; cross-process navigation can evict completed bodies before retrieval.",
      "Canvas PNGs and DOM-referenced blob/data URLs are bounded snapshots. Revoked/unreferenced blobs, transferred OffscreenCanvas, tainted canvas and discarded WebGL buffers may be unavailable; WebGL commands and shader state are not reconstructed.",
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
