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
  return { ...e,
    ...(pair?.request?.rawUrl === e.rawUrl ? { requestHeaders: pair.request.headers, requestHeadersSource: "extra-info" as const } : {}),
    ...(pair?.response?.rawUrl === e.rawUrl ? {
      responseHeaders: pair.response.headers, responseHeadersSource: "extra-info" as const,
      ...(pair.response.status !== null ? { wireStatus: pair.response.status } : {}),
    } : {}),
  };
}
