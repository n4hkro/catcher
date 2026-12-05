import type { Evidence, HttpExchange, Session } from "../core/protocol";
import { records } from "../storage/database";

type HeaderEvent = Extract<Evidence, { kind: "http-headers" }>;
export type ObservedExchange = HttpExchange & {
  wireStatus?: number;
  requestHeadersSource?: "extra-info";
  responseHeadersSource?: "extra-info";
};

export async function extraHeaderIndex(session: Session) {
  const index = new Map<string, { request?: HeaderEvent; response?: HeaderEvent }>();
  for await (const row of records(session.id)) {
    if (row.event.kind !== "http-headers") continue;
    const e = row.event;
    const pair = index.get(e.requestId) ?? {};
    pair[e.phase] = e;
    index.set(e.requestId, pair);
  }
  return index;
}
export function withExtraHeaders(e: HttpExchange, index: Awaited<ReturnType<typeof extraHeaderIndex>>): ObservedExchange {
  const pair = index.get(e.requestId);
  const response = pair?.response?.rawUrl === e.rawUrl ? pair.response : undefined;
  return { ...e,
    ...(pair?.request?.rawUrl === e.rawUrl ? { requestHeaders: pair.request.headers, requestHeadersSource: "extra-info" as const } : {}),
    ...(response ? {
      // A wire 304 updates the cached representation, not its whole header set.
      // Retain absent fields (especially charset) and replace supplied names.
      responseHeaders: response.status === 304 && e.status !== 304
        ? [...e.responseHeaders.filter((h) => !response.headers.some((extra) => extra.name.toLowerCase() === h.name.toLowerCase())), ...response.headers]
        : response.headers,
      responseHeadersSource: "extra-info" as const,
      ...(response.status !== null ? { wireStatus: response.status } : {}),
    } : {}),
  };
}
