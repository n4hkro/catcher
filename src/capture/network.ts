import type { Protocol } from "devtools-protocol";
import {
  LIMITS,
  type ArtifactPurpose,
  type Evidence,
  type HttpExchange,
} from "../core/protocol";
import { endpoint } from "../core/urls";
import { ResponseStreams, type ResponseBuffer } from "./response-stream";
import { ExtraHeaders } from "./extra-headers";

export type CDPSend = <T = unknown>(
  method: string,
  params?: object,
  target?: string,
) => Promise<T>;
export interface CaptureIO {
  work?(job: () => Promise<void>): Promise<void>;
  openBody?(url: string, mime: string, requestId: string): Promise<{
    append(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
    finish(complete?: boolean): Promise<string | null>;
    readonly bytes: number;
  } | null>;
  send: CDPSend;
  allows(url: string): boolean;
  emit(event: Evidence, document?: string, at?: number): Promise<void>;
  save(
    url: string,
    mime: string,
    bytes: Uint8Array<ArrayBuffer>,
    purpose: ArtifactPurpose,
    requestId: string,
    label?: string,
    originalUrl?: string,
  ): Promise<string | null>;
  loss(code: string, count?: number): Promise<void>;
}
type BodyState = HttpExchange["responseBodyState"];
type Body = {
  hash: string | null;
  state: BodyState;
  bytes: number | null;
  encoding: "utf8" | "binary" | null;
};
type Request = {
  id: string;
  rawId: string;
  target: string;
  request: Protocol.Network.Request;
  response?: Protocol.Network.Response;
  frame: string;
  type: string;
  started: number;
  timestamp: number;
  initiator: string;
  cached: boolean;
  post: Promise<Body>;
  stream?: ResponseBuffer;
};
const none = (state: BodyState): Body => ({
  hash: null,
  state,
  bytes: null,
  encoding: null,
});
export function decodeBody(
  body: string,
  base64: boolean,
  limit = LIMITS.asset,
): Uint8Array<ArrayBuffer> | null {
  if (body.length > (base64 ? Math.ceil((limit * 4) / 3) + 4 : limit))
    return null;
  const bytes = base64
    ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(body);
  return bytes.length <= limit ? bytes : null;
}
export function headerList(headers: Protocol.Network.Headers = {}) {
  return Object.entries(headers)
    .slice(0, 128)
    .flatMap(([name, value]) =>
      String(value)
        .split("\n")
        .map((v) => ({ name: name.slice(0, 256), value: v.slice(0, 8192) })),
    )
    .slice(0, 128);
}
function mime(headers: Protocol.Network.Headers = {}) {
  return String(
    Object.entries(headers).find(
      ([k]) => k.toLowerCase() === "content-type",
    )?.[1] ?? "application/octet-stream",
  )
    .split(";")[0]!
    .trim()
    .toLowerCase()
    .slice(0, 120);
}

/** Correlates events synchronously; only reading and storing payloads is asynchronous. */
export class NetworkCapture {
  private pending = new Map<string, Request>();
  private sockets = new Map<string, { url: string; id: string }>();
  private transports = new Map<string, { url: string; id: string }>();
  private tasks = new Set<Promise<void>>();
  private closed = false;
  private sequence = 0;
  private readonly epoch = crypto.randomUUID();
  get workload() { return { pending: this.pending.size, tasks: this.tasks.size }; }
  private streams: ResponseStreams;
  private extra: ExtraHeaders;
  constructor(private io: CaptureIO) {
    this.streams = new ResponseStreams(io);
    this.extra = new ExtraHeaders(
      (event) => this.track(io.emit(event)),
      (url) => io.allows(url),
      () => this.report("cdp-extra-header-limit"),
    );
  }
  private key(target: string, id: string) {
    return target + "\0" + id;
  }
  private track(task: Promise<void>) {
    const guarded = task
      .catch(() => this.io.loss("cdp-storage-error"))
      .catch(() => {});
    this.tasks.add(guarded);
    void guarded.finally(() => this.tasks.delete(guarded));
  }
  private report(code: string) {
    this.track(this.io.loss(code));
  }
  private async body(
    request: Request,
    data: string,
    base64: boolean,
    purpose: "request" | "response" | "stream",
    contentType: string,
    partial = false,
  ): Promise<Body> {
    const bytes = decodeBody(
      data,
      base64,
      purpose === "stream" ? LIMITS.stream : LIMITS.asset,
    );
    if (!bytes) {
      await this.io.loss("cdp-" + purpose + "-size");
      return none("oversize");
    }
    const hash = await this.io.save(
      request.request.url,
      contentType,
      bytes,
      purpose,
      request.id,
    );
    return {
      hash,
      state: hash
        ? partial
          ? "partial"
          : bytes.length
            ? "captured"
            : "empty"
        : "budget",
      bytes: hash ? bytes.length : null,
      encoding: hash ? (base64 ? "binary" : "utf8") : null,
    };
  }
  private async post(request: Request): Promise<Body> {
    const r = request.request;
    const type = mime(r.headers);
    const partial = type.startsWith("multipart/");
    try {
      if (
        r.postDataEntries?.length &&
        r.postDataEntries.every((e) => typeof e.bytes === "string")
      ) {
        const parts = r.postDataEntries.map((e) => decodeBody(e.bytes!, true));
        const size = parts.reduce(
          (n, p) => n + (p?.length ?? LIMITS.asset + 1),
          0,
        );
        if (size > LIMITS.asset) {
          await this.io.loss("cdp-request-size");
          return none("oversize");
        }
        const bytes = new Uint8Array(size);
        let at = 0;
        for (const p of parts) {
          bytes.set(p!, at);
          at += p!.length;
        }
        const hash = await this.io.save(
          r.url,
          type,
          bytes,
          "request",
          request.id,
        );
        return {
          hash,
          state: hash ? (partial ? "partial" : "captured") : "budget",
          bytes: hash ? size : null,
          encoding: hash ? "binary" : null,
        };
      }
      if (typeof r.postData === "string")
        return await this.body(
          request,
          r.postData,
          false,
          "request",
          type,
          partial,
        );
      if (!r.hasPostData) return none("empty");
      const result =
        await this.io.send<Protocol.Network.GetRequestPostDataResponse>(
          "Network.getRequestPostData",
          { requestId: request.rawId },
          request.target,
        );
      return await this.body(
        request,
        result.postData,
        result.base64Encoded ?? false,
        "request",
        type,
        partial,
      );
    } catch {
      await this.io.loss("cdp-request-body-unavailable");
      return none("unavailable");
    }
  }
  private finish(
    r: Request,
    requestId: string,
    timestamp: number,
    state: BodyState,
    encoded: number | null,
    error: string | null = null,
  ) {
    if (!this.io.allows(r.request.url)) {
      if (r.stream) this.streams.release(r.stream);
      return;
    }
    const saturated = this.tasks.size >= LIMITS.captureTasks;
    if (saturated) {
      state = "budget";
      this.report("cdp-body-backpressure");
    }
    const finalState = state;
    const work = async () => {
        let response = none(finalState);
        const status = r.response?.status;
        const noBody =
          r.request.method === "HEAD" ||
          status === 101 ||
          status === 204 ||
          status === 205 ||
          status === 304;
        const spooled = r.stream && !noBody ? await this.streams.finish(r.stream, finalState === "captured").catch(async () => {
          await this.io.loss("cdp-response-disk-write-failed"); return { hash: null, bytes: 0, complete: false };
        }) : null;
        if (spooled) response = { hash: spooled.hash, bytes: spooled.bytes, encoding: "binary",
          state: !spooled.hash ? "failed" : spooled.complete ? spooled.bytes ? "captured" : "empty" : "partial" };
        if (finalState === "captured" && noBody) response = none("empty");
        else if (finalState === "captured" && !spooled) {
          try {
            const result =
              await this.io.send<Protocol.Network.GetResponseBodyResponse>(
                "Network.getResponseBody",
                { requestId },
                r.target,
              );
            response = await this.body(
              r,
              result.body,
              result.base64Encoded,
              "response",
              r.response?.mimeType || mime(r.response?.headers),
            );
          } catch {
            response = none("unavailable");
          }
        }
        if (r.stream) {
          try {
            const bytes = await this.streams.read(r.stream);
            if (!bytes && !spooled && ["pending", "failed", "unavailable"].includes(finalState))
              { await this.io.loss("cdp-response-stream-unavailable"); response = none("unavailable"); }
            if (bytes && !saturated && !noBody && response.state !== "captured" && response.state !== "empty") {
              const hash = await this.io.save(r.request.url,
                r.response?.mimeType || mime(r.response?.headers), bytes,
                "response", r.id, "Observed response stream bytes");
              response = { hash, state: hash
                ? finalState === "captured" && !r.stream.truncated ? (bytes.length ? "captured" : "empty") : "partial"
                : "budget", bytes: hash ? bytes.length : null, encoding: hash ? "binary" : null };
            }
          } finally { this.streams.release(r.stream); }
        }
        if (finalState === "captured" && response.state === "unavailable")
          await this.io.loss("cdp-response-body-unavailable");
        // A terminal exchange cannot keep waiting after the collector stops.
        if (response.state === "pending") response = none("unavailable");
        const requestBody = await r.post;
        if (!this.io.allows(r.request.url)) return;
        const url = endpoint(r.request.url);
        if (!url) return;
        const timing: HttpExchange["timing"] = {};
        for (const [k, v] of Object.entries(r.response?.timing ?? {}))
          if (typeof v === "number" && Number.isFinite(v)) timing[k] = v;
        if (r.response?.timing)
          timing.startOffset = Math.max(
            0,
            (r.response.timing.requestTime - r.timestamp) * 1000,
          );
        await this.io.emit(
          {
            kind: "http",
            requestId: r.id,
            rawUrl: r.request.url,
            url,
            method: r.request.method.slice(0, 32),
            resourceType: r.type.slice(0, 64),
            frameId: r.frame,
            requestHeaders: headerList(r.request.headers),
            responseHeaders: headerList(r.response?.headers),
            status: status ?? null,
            statusText: (r.response?.statusText ?? "").slice(0, 240),
            protocol: (r.response?.protocol ?? "unknown").slice(0, 40),
            mime: (r.response?.mimeType || mime(r.response?.headers)).slice(
              0,
              120,
            ),
            requestBody: requestBody.hash,
            responseBody: response.hash,
            requestBodyEncoding: requestBody.encoding,
            responseBodyEncoding: response.encoding,
            requestBodyState: requestBody.state,
            responseBodyState: response.state,
            started: r.started,
            duration: Math.max(0, (timestamp - r.timestamp) * 1000),
            encoded,
            decoded: response.bytes,
            fromCache: r.cached || !!r.response?.fromDiskCache,
            fromServiceWorker: !!r.response?.fromServiceWorker,
            timing,
            initiator: r.initiator,
            error: error?.slice(0, 360) ?? null,
          },
          r.frame,
          r.started + Math.max(0, (timestamp - r.timestamp) * 1000),
        );
      };
    // Stop/detach finalization must not wait behind new body reads in other tabs.
    // It only drains already accepted bytes; no new browser body allocation.
    this.track(this.io.work && finalState === "captured" ? this.io.work(work) : work());
  }
  handle(method: string, raw: unknown, target = "") {
    if (this.closed) return;
    if (method.startsWith("Network.webTransport")) {
      const event = raw as Protocol.Network.WebTransportCreatedEvent;
      const key = this.key(target, event.transportId);
      if (method === "Network.webTransportCreated" && this.io.allows(event.url) && event.url.length <= 8192 && this.transports.size < LIMITS.requests)
        this.transports.set(key, { url: event.url, id: `${this.epoch}:wt:${++this.sequence}` });
      const item = this.transports.get(key);
      if (item && this.io.allows(item.url)) this.track(this.io.emit({ kind: "transport", transport: "webtransport",
        action: method.endsWith("Created") ? "created" : method.endsWith("Closed") ? "closed" : "connected",
        connectionId: item.id, target: (target || "root").slice(0, 120), url: endpoint(item.url), rawUrl: item.url, payload: "not-observed" }));
      if (method.endsWith("Closed")) this.transports.delete(key);
      return;
    }
    const p = raw as { requestId?: string };
    const requestId = p.requestId ?? "";
    const key = this.key(target, requestId);
    if (method === "Network.requestWillBeSentExtraInfo" || method === "Network.responseReceivedExtraInfo") {
      const info = raw as Protocol.Network.ResponseReceivedExtraInfoEvent;
      this.extra.extra(key, method === "Network.requestWillBeSentExtraInfo" ? "request" : "response",
        headerList(info.headers), info.statusCode ?? null);
      return;
    }
    if (method === "Network.requestWillBeSent") {
      const p = raw as Protocol.Network.RequestWillBeSentEvent;
      const previous = this.pending.get(key);
      if (p.redirectResponse) this.extra.response(key, !!p.redirectHasExtraInfo);
      if (previous) {
        this.pending.delete(key);
        previous.response = p.redirectResponse;
        this.finish(
          previous,
          requestId,
          p.timestamp,
          p.redirectResponse ? "redirect" : "unavailable",
          null,
        );
      }
      if (!this.io.allows(p.request.url) || p.request.url.length > 8192) {
        this.extra.request(key, "", "");
        return;
      }
      if (this.pending.size >= LIMITS.requests) {
        this.extra.request(key, "", "");
        this.report("cdp-request-limit");
        return;
      }
      const r: Request = {
        id: `${this.epoch}:${++this.sequence}:${requestId}`.slice(0, 240),
        rawId: requestId,
        target,
        request: p.request,
        frame: (p.frameId ?? "").slice(0, 120),
        type: p.type ?? "Other",
        started: p.wallTime * 1000,
        timestamp: p.timestamp,
        initiator: JSON.stringify(p.initiator).slice(0, 8192),
        cached: false,
        post: Promise.resolve(none("empty")),
      };
      this.pending.set(key, r);
      this.extra.request(key, r.id, r.request.url);
      if (
        r.request.hasPostData ||
        r.request.postData !== undefined ||
        r.request.postDataEntries?.length
      ) {
        if (this.tasks.size < LIMITS.captureTasks) {
          r.post = this.post(r);
          this.track(r.post.then(() => {}));
        } else {
          r.post = Promise.resolve(none("budget"));
          this.report("cdp-body-backpressure");
        }
      }
      return;
    }
    const r = this.pending.get(key);
    if (method === "Network.responseReceived" && r) {
      r.response = (raw as Protocol.Network.ResponseReceivedEvent).response;
      this.extra.response(key, !!(raw as Protocol.Network.ResponseReceivedEvent).hasExtraInfo && !r.cached);
      if (!r.stream && ["Fetch", "XHR", "EventSource"].includes(r.type)) {
        r.stream = this.streams.begin(r.rawId, target, { url: r.request.url, mime: r.response?.mimeType || mime(r.response?.headers), id: r.id });
        if (!r.stream) this.report("cdp-response-stream-limit");
      }
      return;
    }
    if (method === "Network.responseReceived" && !r)
      this.extra.response(key, !!(raw as Protocol.Network.ResponseReceivedEvent).hasExtraInfo);
    if (method === "Network.dataReceived" && r?.stream) {
      const data = (raw as Protocol.Network.DataReceivedEvent).data;
      if (data) this.streams.append(r.stream, data);
      return;
    }
    if (method === "Network.requestServedFromCache" && r) {
      r.cached = true;
      return;
    }
    if (
      (method === "Network.loadingFinished" ||
        method === "Network.loadingFailed") &&
      r
    ) {
      this.pending.delete(key);
      const p = raw as Protocol.Network.LoadingFinishedEvent &
        Partial<Protocol.Network.LoadingFailedEvent>;
      this.finish(
        r,
        requestId,
        p.timestamp,
        p.errorText ? "failed" : "captured",
        p.encodedDataLength ?? null,
        p.errorText ?? null,
      );
      this.extra.finish(key, method === "Network.loadingFailed");
      return;
    }
    if ((method === "Network.loadingFinished" || method === "Network.loadingFailed") && !r)
      this.extra.finish(key, method === "Network.loadingFailed");
    if (method === "Network.webSocketCreated") {
      const p = raw as Protocol.Network.WebSocketCreatedEvent;
      if (!this.io.allows(p.url) || p.url.length > 8192) return;
      if (this.sockets.size >= LIMITS.requests) {
        this.report("cdp-socket-limit");
        return;
      }
      this.sockets.set(key, {
        url: p.url,
        id: `${this.epoch}:ws:${++this.sequence}`,
      });
    }
    const socket = this.sockets.get(key);
    const sse = method === "Network.eventSourceMessageReceived" && r;
    if (!socket && !sse) return;
    if (method === "Network.webSocketClosed") this.sockets.delete(key);
    const url = socket?.url ?? r!.request.url;
    if (!this.io.allows(url)) return;
    const u = endpoint(url);
    if (!u) return;
    const frame = (raw as Protocol.Network.WebSocketFrameReceivedEvent)
      .response;
    const sseData = raw as Protocol.Network.EventSourceMessageReceivedEvent;
    const message =
      method === "Network.eventSourceMessageReceived" ||
      method === "Network.webSocketFrameReceived" ||
      method === "Network.webSocketFrameSent";
    if (
      !message &&
      ![
        "Network.webSocketCreated",
        "Network.webSocketClosed",
        "Network.webSocketFrameError",
      ].includes(method)
    )
      return;
    const id = socket?.id ?? r!.id;
    const data = message ? (sse ? sseData.data : frame.payloadData) : "";
    const at = Date.now();
    const sequence = ++this.sequence;
    if (this.tasks.size >= LIMITS.captureTasks) {
      this.report("cdp-stream-backpressure");
      return;
    }
    this.track(
      (async () => {
        const bytes = message
          ? decodeBody(data, !sse && frame.opcode !== 1, LIMITS.stream)
          : new Uint8Array();
        if (!bytes) await this.io.loss("cdp-stream-size");
        const hash =
          bytes && message
            ? await this.io.save(
                url,
                !sse && frame.opcode !== 1
                  ? "application/octet-stream"
                  : "text/plain",
                bytes,
                "stream",
                id,
              )
            : null;
        if (!this.io.allows(url)) return;
        await this.io.emit(
          {
            kind: "stream",
            requestId: id,
            transport: sse ? "eventsource" : "websocket",
            action: message
              ? "message"
              : method.endsWith("Created")
                ? "open"
                : method.endsWith("Closed")
                  ? "close"
                  : "error",
            direction: message
              ? method.endsWith("Sent")
                ? "sent"
                : "received"
              : "none",
            url: u,
            rawUrl: url,
            opcode: frame?.opcode ?? null,
            name: sse ? sseData.eventName.slice(0, 240) : "",
            eventId: sse ? sseData.eventId.slice(0, 240) : "",
            body: hash,
            bytes: bytes?.length ?? data.length,
            complete: !message || !!hash,
            sequence,
          },
          r?.frame,
          at,
        );
      })(),
    );
  }
  async stop() {
    this.closed = true;
    const pending = [...this.pending.values()];
    this.pending.clear();
    this.sockets.clear();
    this.transports.clear();
    if (pending.length)
      this.track(this.io.loss("cdp-request-unfinished", pending.length));
    for (const r of pending)
      this.finish(
        r,
        "",
        r.timestamp + Math.max(0, Date.now() - r.started) / 1000,
        "pending",
        null,
        "Capture stopped before request completed",
      );
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
    const missing = this.extra.clear();
    if (missing) await this.io.loss("cdp-extra-headers-unavailable", missing);
  }
  detach(target: string) {
    for (const key of this.transports.keys()) if (key.startsWith(target + "\0")) this.transports.delete(key);
    const missing = this.extra.clear(target);
    if (missing) this.track(this.io.loss("cdp-extra-headers-unavailable", missing));
    for (const [key, r] of this.pending)
      if (r.target === target) {
        this.pending.delete(key);
        this.finish(
          r,
          r.rawId,
          r.timestamp + Math.max(0, Date.now() - r.started) / 1000,
          "unavailable",
          null,
          "Frame target detached",
        );
      }
    for (const key of this.sockets.keys())
      if (key.startsWith(target + "\0")) this.sockets.delete(key);
  }
}
