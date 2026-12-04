import { WARC_1_1, WARCRecord, WARCSerializer } from "warcio";
import { assets, records } from "../storage/database";
import type { Asset, Session } from "../core/protocol";
import { VERSION } from "../core/protocol";
import { extraHeaderIndex, withExtraHeaders } from "./http-headers";

async function* blobBytes(blob: Blob): AsyncGenerator<Uint8Array> {
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) return;
      yield result.value;
    }
  } finally {
    reader.releaseLock();
  }
}

async function* recordBytes(record: WARCRecord) {
  const serializer = new WARCSerializer(record, {
    gzip: false,
    digest: { algo: "sha-256", prefix: "sha256:", base32: true },
  });
  yield* serializer;
}

async function* archiveBytes(session: Session) {
  const info = WARCRecord.createWARCInfo(
    {
      date: new Date(session.created).toISOString(),
      filename: "catcher.warc",
      warcVersion: WARC_1_1,
    },
    {
      format: "WARC File Format 1.1",
      software: "Catcher " + VERSION,
      "created-at": new Date(session.created).toISOString(),
    },
  );
  yield* recordBytes(info);

  const byHash = new Map<string, Asset>();
  for await (const asset of assets(session.id)) byHash.set(asset.hash, asset);

  const captured = new Set<string>();
  const extraHeaders = await extraHeaderIndex(session);
  for await (const row of records(session.id)) {
    if (row.event.kind !== "http") continue;
    const e = withExtraHeaders(row.event, extraHeaders);
    const target = e.rawUrl;
    const date = new Date(e.started).toISOString();
    const requestBody = e.requestBody ? byHash.get(e.requestBody) : undefined;
    const responseBody = e.responseBody
      ? byHash.get(e.responseBody)
      : undefined;
    // A wire 304 validates a cached 200 representation. The archived body
    // needs effective representation headers as well as the validation headers.
    const responseHeaders = e.wireStatus === 304 && e.status !== 304
      ? [...row.event.responseHeaders.filter((h) => !e.responseHeaders.some((extra) => extra.name.toLowerCase() === h.name.toLowerCase())), ...e.responseHeaders]
      : e.responseHeaders;
    const clean = (
      headers: Array<{ name: string; value: string }>,
      size: number,
      decoded: boolean,
      utf8: boolean,
    ) => [
      ...headers
        .filter(
          (h) =>
            ![
              "content-length",
              "transfer-encoding",
              ...(decoded ? ["content-encoding"] : []),
            ].includes(h.name.toLowerCase()),
        )
        .map((h): [string, string] => [
          h.name.replace(/[\r\n]/g, ""),
          (utf8 && h.name.toLowerCase() === "content-type"
            ? h.value.replace(
                /;\s*charset\s*=\s*(?:"[^"]*"|'[^']*'|[^;\s]*)/gi,
                "",
              ) + "; charset=utf-8"
            : h.value
          ).replace(/[\r\n]/g, " "),
        ]),
      ["Content-Length", String(size)] as [string, string],
    ];
    const url = new URL(target);
    const request = WARCRecord.create(
      {
        url: target,
        date,
        type: "request",
        warcVersion: WARC_1_1,
        statusline: `${e.method} ${url.pathname}${url.search} HTTP/1.1`,
        httpHeaders: clean(
          e.requestHeaders,
          requestBody?.bytes ?? 0,
          false,
          e.requestBodyEncoding === "utf8",
        ),
        warcHeaders: {
          "WARC-Comment":
            "Browser representation. Multipart uploads may omit file bytes. Original transport header values are retained in inventory.json.",
          ...(!["captured", "empty"].includes(e.requestBodyState)
            ? { "WARC-Truncated": "unspecified" }
            : {}),
        },
      },
      requestBody ? blobBytes(requestBody.data) : undefined,
    );
    yield* recordBytes(request);
    if (e.status !== null) {
      const response = WARCRecord.create(
        {
          url: target,
          date,
          type: "response",
          warcVersion: WARC_1_1,
          statusline: `HTTP/1.1 ${e.status} ${e.statusText.replace(/[\r\n]/g, " ")}`,
          httpHeaders: clean(
            responseHeaders,
            responseBody?.bytes ?? 0,
            true,
            e.responseBodyEncoding === "utf8",
          ),
          warcHeaders: {
            "WARC-Concurrent-To": request.warcHeader("WARC-Record-ID")!,
            "WARC-Comment":
              "Browser-decoded representation; Content-Encoding, Transfer-Encoding and Content-Length have been normalized. Original protocol and headers are in inventory.json.",
            ...(!["captured", "empty"].includes(e.responseBodyState)
              ? { "WARC-Truncated": "unspecified" }
              : {}),
          },
        },
        responseBody ? blobBytes(responseBody.data) : undefined,
      );
      yield* recordBytes(response);
    }
    if (e.requestBody) captured.add(e.requestBody);
    if (e.responseBody) captured.add(e.responseBody);
  }

  const seen = new Set<string>();
  for await (const row of records(session.id)) {
    if (row.event.kind !== "asset") continue;
    if (
      (row.event.purpose === "request" || row.event.purpose === "response") &&
      captured.has(row.event.hash)
    )
      continue;
    const key = [
      row.event.hash,
      row.event.rawUrl ?? row.event.url.origin + row.event.url.path,
      row.event.mime,
      row.event.purpose ?? "resource",
    ].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    const asset = byHash.get(row.event.hash);
    if (!asset) continue;
    const target =
      row.event.rawUrl ?? row.event.url.origin + row.event.url.path;
    const record = WARCRecord.create(
      {
        url: target,
        date: new Date(row.at).toISOString(),
        type: "resource",
        warcVersion: WARC_1_1,
        warcHeaders: {
          "Content-Type": row.event.mime,
          "WARC-Profile":
            "https://github.com/orkhust/catcher/captured-representation",
          "WARC-Comment":
            "Captured representation stored by Catcher. The original HTTP response headers are unavailable.",
        },
      },
      blobBytes(asset.data),
    );
    yield* recordBytes(record);
  }
}

export function warcStream(session: Session) {
  const iterator = archiveBytes(session);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}
