import { records } from "../storage/database";
import { extraHeaderIndex, withExtraHeaders, type ObservedExchange } from "./http-headers";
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
        size: body?.size ?? (e.responseBodyState === "empty" ? 0 : -1),
        mimeType: e.mime,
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

type PendingEntry = { started: number; read: () => Promise<HarEntry> };

async function* unsortedEntries(s: Session): AsyncGenerator<PendingEntry> {
  const extraHeaders = await extraHeaderIndex(s);
  const groups = new Map<string, NetworkRow[]>();
  const deep: HttpExchange[] = [],
    streamRows: Array<StoredSample & { event: StreamMessage }> = [];
  for await (const row of records(s.id)) {
    if (row.event.kind === "http") deep.push(row.event);
    if (row.event.kind === "stream")
      streamRows.push(row as StoredSample & { event: StreamMessage });
    if (row.event.kind !== "network") continue;
    const key = [row.frame, row.document, row.event.requestId].join("\u0000");
    const group = groups.get(key) ?? [];
    group.push(row as NetworkRow);
    groups.set(key, group);
  }

  const entries: HarEntry[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.at - b.at);
    let hop: NetworkRow[] = [];
    for (const row of group) {
      if (
        row.event.phase === "request" &&
        hop.length > 0 &&
        ["redirect", "complete", "error"].includes(hop.at(-1)!.event.phase)
      ) {
        entries.push(hopEntry(hop));
        hop = [];
      }
      hop.push(row);
    }
    if (hop.length) entries.push(hopEntry(hop));
  }
  const streamsByRequest = new Map<
    string,
    Array<StoredSample & { event: StreamMessage }>
  >();
  for (const row of streamRows) {
    const list = streamsByRequest.get(row.event.requestId) ?? [];
    list.push(row);
    streamsByRequest.set(row.event.requestId, list);
  }
  for (const list of streamsByRequest.values())
    list.sort((a, b) => a.event.sequence - b.event.sequence);
  const deepTimes = new Map<string, number[]>();
  deep.sort((a, b) => a.started - b.started);
  for (const e of deep) {
    const key = e.method + " " + endpointUrl({ url: e.url } as NetworkEvent);
    const times = deepTimes.get(key) ?? [];
    times.push(e.started);
    deepTimes.set(key, times);
    const messages = (streamsByRequest.get(e.requestId) ?? []).filter(
      (row) => row.event.action === "message",
    );
    yield { started: e.started, read: () => deepEntry(s, withExtraHeaders(e, extraHeaders), messages) };
  }
  entries.sort(
    (a, b) => Date.parse(a.startedDateTime) - Date.parse(b.startedDateTime),
  );
  const deepTimeOffsets = new Map<string, number>();
  for (const entry of entries) {
    // Both sources remain in inventory.json; prefer the body-bearing CDP entry in HAR.
    const times =
      deepTimes.get(entry.request.method + " " + entry.request.url) ?? [];
    const at = Date.parse(entry.startedDateTime);
    const key = entry.request.method + " " + entry.request.url;
    let next = deepTimeOffsets.get(key) ?? 0;
    while (times[next] !== undefined && times[next]! <= at - 250) next++;
    deepTimeOffsets.set(key, next);
    if (times[next] !== undefined && Math.abs(times[next]! - at) < 250) {
      // One body-bearing CDP exchange may suppress only one metadata-only
      // webRequest entry. Reusing the same timestamp can hide concurrent or
      // repeated requests to the same endpoint.
      deepTimeOffsets.set(key, next + 1);
      continue;
    }
    yield { started: at, read: async () => entry };
  }
  for (const [id, rows] of streamsByRequest) {
    if (rows[0]?.event.transport !== "websocket") continue;
    const first = rows[0]!;
    yield {
      started: first.at,
      read: async () => {
        const messages = [];
        for (const row of rows.filter((r) => r.event.action === "message")) {
          const body = await artifactBody(
            s.id,
            row.event.body,
            row.event.opcode === 1 ? "text/plain" : "application/octet-stream",
            row.event.opcode === 1 ? "utf8" : "binary",
          );
          messages.push({
            type: row.event.direction === "sent" ? "send" : "receive",
            time: row.at / 1000,
            opcode: row.event.opcode,
            data: body?.text ?? "",
            _encoding: body?.encoding,
            _complete: row.event.complete,
          });
        }
        return {
          startedDateTime: new Date(first.at).toISOString(),
          time: Math.max(0, rows.at(-1)!.at - first.at),
          request: {
            method: "GET",
            url: first.event.rawUrl,
            httpVersion: "unknown",
            headers: [],
            queryString: [],
            cookies: [],
            headersSize: -1,
            bodySize: -1,
          },
          response: {
            status: 0,
            statusText: "",
            httpVersion: "unknown",
            headers: [],
            cookies: [],
            content: { size: 0, mimeType: "" },
            redirectURL: "",
            headersSize: -1,
            bodySize: -1,
          },
          cache: {},
          timings: {
            blocked: -1,
            dns: -1,
            connect: -1,
            send: -1,
            wait: -1,
            receive: -1,
            ssl: -1,
          },
          comment:
            "WebSocket messages observed through CDP. The handshake is not reconstructed.",
          _rawCapture: {
            source: "debugger",
            requestId: id,
            resourceType: "WebSocket",
            frame: -1,
            document: "",
            phases: ["stream"],
            error: "",
          },
          _webSocketMessages: messages,
        };
      },
    };
  }
}

/** Order every capture source together before serializing HAR's entry array. */
async function* entries(s: Session): AsyncGenerator<HarEntry> {
  const pending: PendingEntry[] = [];
  for await (const entry of unsortedEntries(s)) pending.push(entry);
  // Sort metadata before reading payloads. Repeated requests may reference one
  // stored body thousands of times; retaining every expanded entry defeats
  // stream backpressure and the content-addressed asset budget.
  pending.sort((a, b) => a.started - b.started);
  for (const entry of pending) yield await entry.read();
}

export async function har(s: Session) {
  const all: HarEntry[] = [];
  for await (const entry of entries(s)) all.push(entry);
  return {
    log: {
      version: "1.2",
      creator: { name: "Catcher", version: VERSION },
      entries: all,
    },
  };
}
export function harStream(s: Session) {
  async function* json() {
    yield '{"log":{"version":"1.2","creator":' + JSON.stringify({ name: "Catcher", version: VERSION }) + ',"entries":[';
    let first = true;
    for await (const entry of entries(s)) {
      yield (first ? "" : ",") + JSON.stringify(entry);
      first = false;
    }
    yield "]}}";
  }
  return textStream(json());
}
