import { ExportScratch } from "./scratch";
import { database, records } from "../storage/database";
import { withExtraHeaders, type ObservedExchange } from "./http-headers";
import type {
  Evidence,
  HttpExchange,
  Session,
  StoredSample,
  StreamMessage,
} from "../core/protocol";
import { artifactBody, textStream } from "./streams";
import { VERSION } from "../core/protocol";

type NetworkEvent = Extract<Evidence, { kind: "network" }>;
type NetworkRow = StoredSample & { event: NetworkEvent };
type HarHeader = { name: string; value: string };
type HarEntry = {
  startedDateTime: string;
  time: number;
  request: {
    method: string;
    url: string;
    httpVersion: string;
    headers: HarHeader[];
    queryString: Array<{ name: string; value: string }>;
    cookies: unknown[];
    headersSize: number;
    bodySize: number;
    postData?: { mimeType: string; text: string; _encoding?: string };
  };
  response: {
    status: number;
    statusText: string;
    httpVersion: string;
    headers: HarHeader[];
    cookies: unknown[];
    content: {
      size: number;
      mimeType: string;
      text?: string;
      encoding?: string;
      _file?: string;
    };
    redirectURL: string;
    headersSize: number;
    bodySize: number;
  };
  cache: Record<string, unknown>;
  timings: {
    blocked: number;
    dns: number;
    connect: number;
    send: number;
    wait: number;
    receive: number;
    ssl: number;
  };
  comment: string;
  _rawCapture: {
    tab?: number;
    requestId: string;
    resourceType: string;
    frame: number;
    document: string;
    phases: string[];
    error: string;
    source?: string;
    requestBodyState?: string;
    responseBodyState?: string;
    fromCache?: boolean | null;
    fromServiceWorker?: boolean;
    wireStatus?: number;
    requestHeadersSource?: string;
    responseHeadersSource?: string;
  };
  _webSocketMessages?: unknown[];
  _eventSourceMessages?: unknown[];
};

function endpointUrl(event: NetworkEvent) {
  const query = event.url.queryKeys
    .map((key) => encodeURIComponent(key) + "={redacted}")
    .join("&");
  return event.url.origin + event.url.path + (query ? "?" + query : "");
}

function hopEntry(rows: NetworkRow[]): HarEntry {
  const first = rows[0]!;
  const event = rows.find((row) => row.event.phase === "request") ?? first;
  // Completion/error events can omit fields observed in earlier header events.
  const latest = [...rows].reverse();
  const requestHeaders = rows.find(
    (row) => row.event.phase === "request-headers",
  )?.event.headerNames;
  const responseHeaders = latest.find((row) => row.event.phase === "headers")?.event.headerNames;
  const start = first.at;
  const end = rows.at(-1)!.at;
  const headerAt = rows.find((row) =>
    ["headers", "response", "redirect", "complete", "error"].includes(
      row.event.phase,
    ),
  )?.at;
  const wait = headerAt === undefined ? -1 : Math.max(0, headerAt - start);
  const duration = Math.max(0, end - start);
  const receive = wait < 0 ? -1 : Math.max(0, duration - wait);
  const size = latest.find((row) => row.event.size !== null)?.event.size ?? -1;
  const error = rows.find((row) => row.event.phase === "error")?.event.error;
  const redirect = rows.find((row) => row.event.phase === "redirect")?.event
    .redirect;
  const toHeaders = (names: string[] | undefined) =>
    (names ?? []).map((name) => ({ name, value: "" }));

  return {
    startedDateTime: new Date(start).toISOString(),
    time: duration,
    request: {
      method: event.event.method,
      url: endpointUrl(event.event),
      httpVersion: "unknown",
      headers: toHeaders(requestHeaders),
      queryString: event.event.url.queryKeys.map((name) => ({
        name,
        value: "{redacted}",
      })),
      cookies: [],
      headersSize: -1,
      bodySize: -1,
    },
    response: {
      status: latest.find((row) => row.event.status !== null)?.event.status ?? 0,
      statusText: "",
      httpVersion: "unknown",
      headers: toHeaders(responseHeaders),
      cookies: [],
      content: {
        size,
        mimeType: latest.find((row) => row.event.mime !== null)?.event.mime ?? "",
      },
      redirectURL: redirect ? redirect.origin + redirect.path : "",
      headersSize: -1,
      bodySize: size,
    },
    cache: {},
    timings: {
      blocked: -1,
      dns: -1,
      connect: -1,
      send: -1,
      wait,
      receive,
      ssl: -1,
    },
    comment:
      "Metadata reconstructed from browser webRequest events. Header values and bodies were not captured.",
    _rawCapture: {
      tab: event.tab,
      requestId: event.event.requestId,
      resourceType: event.event.resourceType,
      frame: event.frame,
      document: event.document,
      phases: [...new Set(rows.map((row) => row.event.phase))],
      error: error ?? "",
      fromCache: latest.find((row) => row.event.fromCache !== null)?.event.fromCache ?? null,
    },
  };
}

async function deepEntry(
  s: Session,
  e: ObservedExchange,
  streams: Array<StoredSample & { event: StreamMessage }>,
  tab: number,
): Promise<HarEntry> {
  const requestType =
    e.requestHeaders.find((h) => h.name.toLowerCase() === "content-type")
      ?.value ?? "application/octet-stream";
  const responseType =
    e.responseHeaders.find((h) => h.name.toLowerCase() === "content-type")
      ?.value ?? e.mime;
  const requestBody = await artifactBody(
      s.id,
      e.requestBody,
      requestType,
      e.requestBodyEncoding,
    ),
    body = await artifactBody(
      s.id,
      e.responseBody,
      responseType,
      e.responseBodyEncoding,
    );
  const bodyMeta = e.responseBody ? await (await database()).get("assets", [s.id, e.responseBody]) : undefined;
  const n = (k: string) =>
    typeof e.timing[k] === "number" ? (e.timing[k] as number) : -1;
  const span = (a: string, b: string) =>
    n(a) >= 0 && n(b) >= 0 ? Math.max(0, n(b) - n(a)) : -1;
  const dns = span("dnsStart", "dnsEnd"),
    connect = span("connectStart", "connectEnd"),
    ssl = span("sslStart", "sslEnd");
  const send = span("sendStart", "sendEnd"),
    wait = span("sendEnd", "receiveHeadersEnd");
  const headers = n("receiveHeadersEnd");
  // CDP's offsets share requestTime, so derive receive from the total with known phases.
  const receive =
    headers >= 0
      ? Math.max(0, e.duration - Math.max(0, n("startOffset")) - headers)
      : -1;
  const known = [dns, connect, send, wait, receive].reduce(
    (total, value) => total + Math.max(0, value),
    0,
  );
  const entry: HarEntry = {
    startedDateTime: new Date(e.started).toISOString(),
    time: e.duration,
    request: {
      method: e.method,
      url: e.rawUrl,
      httpVersion: e.protocol,
      headers: e.requestHeaders,
      queryString: [...new URL(e.rawUrl).searchParams].map(([name, value]) => ({
        name,
        value,
      })),
      cookies: [],
      headersSize: -1,
      bodySize: requestBody?.size ?? (e.requestBodyState === "empty" ? 0 : -1),
      ...(requestBody
        ? {
            postData: {
              mimeType:
                e.requestHeaders.find(
                  (h) => h.name.toLowerCase() === "content-type",
                )?.value ?? "application/octet-stream",
              text: requestBody.text,
              ...(requestBody.encoding
                ? { _encoding: requestBody.encoding }
                : {}),
            },
          }
        : {}),
    },
    response: {
      status: e.status ?? 0,
      statusText: e.statusText,
      httpVersion: e.protocol,
      headers: e.responseHeaders,
      cookies: [],
      content: {
        size: body?.size ?? bodyMeta?.bytes ?? (e.responseBodyState === "empty" ? 0 : -1),
        mimeType: e.mime,
        ...(e.responseBody && !body ? { _file: "assets/" + e.responseBody } : {}),
        ...(body
          ? {
              text: body.text,
              ...(body.encoding ? { encoding: body.encoding } : {}),
            }
          : {}),
      },
      redirectURL:
        e.responseHeaders.find((h) => h.name.toLowerCase() === "location")
          ?.value ?? "",
      headersSize: -1,
      bodySize: Number(
        e.responseHeaders.find((h) => h.name.toLowerCase() === "content-length")
          ?.value ?? -1,
      ),
    },
    cache: {},
    timings: {
      blocked: Math.max(0, e.duration - known),
      dns,
      connect,
      send,
      wait,
      receive,
      ssl,
    },
    comment:
      "Browser-observed CDP representation. Body availability is recorded in _rawCapture; multipart upload files may be omitted by the browser.",
    _rawCapture: {
      tab,
      source: "debugger",
      requestId: e.requestId,
      resourceType: e.resourceType,
      frame: -1,
      document: e.frameId,
      phases: ["request", "response"],
      error: e.error ?? "",
      requestBodyState: e.requestBodyState,
      responseBodyState: e.responseBodyState,
      fromCache: e.fromCache,
      fromServiceWorker: e.fromServiceWorker,
      wireStatus: e.wireStatus,
      requestHeadersSource: e.requestHeadersSource ?? "provisional",
      responseHeadersSource: e.responseHeadersSource ?? "provisional",
    },
  };
  const messages = [];
  for (const row of streams) {
    const data = await artifactBody(s.id, row.event.body, "text/plain", "utf8");
    messages.push({
      type: row.event.direction === "sent" ? "send" : "receive",
      time: row.at / 1000,
      opcode: row.event.opcode,
      eventName: row.event.name,
      eventId: row.event.eventId,
      data: data?.text ?? "",
      _encoding: data?.encoding,
      _complete: row.event.complete,
    });
  }
  if (messages.length) entry._eventSourceMessages = messages;
  return entry;
}

type Staged = { type: "deep"; row: StoredSample & { event: HttpExchange } } |
  { type: "metadata"; entry: HarEntry } | { type: "socket"; row: StoredSample & { event: StreamMessage }; ended: number };
const requestGroup = (tab: number, id: string) => JSON.stringify([tab, id]);
const claimGroup = (tab: number, method: string, url: string) => JSON.stringify([tab, method, url]);

async function stage(s: Session, scratch: ExportScratch) {
  for await (const row of records(s.id)) {
    const e = row.event, tab = row.tab ?? s.tab, id = row.id!;
    if (e.kind === "http") {
      await scratch.put("entry", "", e.started, id, { type: "deep", row });
      await scratch.put("claim", claimGroup(tab, e.method, endpointUrl({ url: e.url } as NetworkEvent)), e.started, id, true);
    } else if (e.kind === "network")
      await scratch.put("network", JSON.stringify([tab, row.frame, row.document, e.requestId]), row.at, id, row);
    else if (e.kind === "http-headers") await scratch.put("headers", requestGroup(tab, e.requestId), row.at, id, e);
    else if (e.kind === "stream") await scratch.put("stream", requestGroup(tab, e.requestId), e.sequence, id, row);
  }
  for await (const group of scratch.groups("network")) {
    let hop: NetworkRow[] = [];
    const flush = async () => {
      if (!hop.length) return;
      const entry = hopEntry(hop), at = Date.parse(entry.startedDateTime);
      let suppressed = false;
      for await (const claim of scratch.rows("claim", claimGroup(entry._rawCapture.tab ?? s.tab, entry.request.method, entry.request.url), at - 249, at + 249)) {
        await scratch.remove(claim.key); suppressed = true; break;
      }
      if (!suppressed) await scratch.put("entry", "", at, hop[0]!.id!, { type: "metadata", entry });
      hop = [];
    };
    for await (const { value: row } of scratch.rows<NetworkRow>("network", group)) {
      if (row.event.phase === "request" && hop.length && ["redirect", "complete", "error"].includes(hop.at(-1)!.event.phase)) await flush();
      // Only the first observation and latest occurrence of each phase affect a HAR hop.
      if (hop.length > 1) hop = hop.filter((previous, i) => i === 0 || previous.event.phase !== row.event.phase);
      hop.push(row);
    }
    await flush();
  }
  for await (const group of scratch.groups("stream")) {
    let first: StoredSample & { event: StreamMessage } | undefined, ended = 0;
    for await (const { value: row } of scratch.rows<StoredSample & { event: StreamMessage }>("stream", group)) {
      first ??= row; ended = row.at;
    }
    if (first?.event.transport === "websocket") await scratch.put("entry", "", first.at, first.id!, { type: "socket", row: first, ended });
  }
}

export async function exportHeaders(scratch: ExportScratch, e: HttpExchange, tab: number) {
  const pair: { request?: Extract<Evidence, { kind: "http-headers" }>; response?: Extract<Evidence, { kind: "http-headers" }> } = {};
  for await (const { value } of scratch.rows<Extract<Evidence, { kind: "http-headers" }>>("headers", requestGroup(tab, e.requestId))) pair[value.phase] = value;
  return withExtraHeaders(e, new Map([[e.requestId, pair]]));
}
function socketEntry(row: StoredSample & { event: StreamMessage }, ended: number): HarEntry {
  return { startedDateTime: new Date(row.at).toISOString(), time: Math.max(0, ended - row.at),
    request: { method: "GET", url: row.event.rawUrl, httpVersion: "unknown", headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
    response: { status: 0, statusText: "", httpVersion: "unknown", headers: [], cookies: [], content: { size: 0, mimeType: "" }, redirectURL: "", headersSize: -1, bodySize: -1 },
    cache: {}, timings: { blocked: -1, dns: -1, connect: -1, send: -1, wait: -1, receive: -1, ssl: -1 },
    comment: "WebSocket observations; handshake is not reconstructed.",
    _rawCapture: { tab: row.tab, source: row.source, requestId: row.event.requestId, resourceType: "WebSocket", frame: row.frame,
      document: row.document, phases: ["stream"], error: "" } };
}
/** Metadata ordering/grouping lives on disk; bodies and stream messages are expanded one at a time. */
export function harStream(s: Session) {
  async function* json() {
    const scratch = await ExportScratch.create();
    try {
      await stage(s, scratch);
      yield '{"log":{"version":"1.2","creator":' + JSON.stringify({ name: "Catcher", version: VERSION }) + ',"entries":[';
      let first = true;
      for await (const { value } of scratch.rows<Staged>("entry", "")) {
        const entry = value.type === "metadata" ? value.entry : value.type === "socket" ? socketEntry(value.row, value.ended) :
          await deepEntry(s, await exportHeaders(scratch, value.row.event, value.row.tab ?? s.tab), [], value.row.tab ?? s.tab);
        yield (first ? "" : ",") + JSON.stringify(entry).slice(0, -1); first = false;
        if (value.type !== "metadata") {
          const row = value.row;
          yield ',"' + (value.type === "socket" ? "_webSocketMessages" : "_eventSourceMessages") + '":[';
          let firstMessage = true;
          for await (const { value: message } of scratch.rows<StoredSample & { event: StreamMessage }>("stream", requestGroup(row.tab ?? s.tab, row.event.requestId))) {
            const e = message.event; if (e.action !== "message") continue;
            const text = e.transport === "eventsource" || e.opcode === 1;
            const body = await artifactBody(s.id, e.body, text ? "text/plain" : "application/octet-stream", text ? "utf8" : "binary");
            yield (firstMessage ? "" : ",") + JSON.stringify({ type: e.direction === "sent" ? "send" : "receive", time: message.at / 1000,
              opcode: e.opcode, eventName: e.name, eventId: e.eventId, data: body?.text ?? "", _encoding: body?.encoding,
              _complete: e.complete, _file: e.body ? "assets/" + e.body : undefined });
            firstMessage = false;
          }
          yield "]";
        }
        yield "}";
      }
      yield "]}}";
    } finally { await scratch.close(); }
  }
  return textStream(json(), false);
}

/** Convenience helper for small callers; production export uses harStream. */
export async function har(s: Session): Promise<{ log: { version: string; creator: { name: string; version: string }; entries: HarEntry[] } }> {
  return JSON.parse(await new Response(harStream(s)).text());
}
