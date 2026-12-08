import { WARC_1_1, WARCRecord, WARCSerializer } from "warcio";
import { assetChunks, database, records } from "../storage/database";
import type { Asset, Session } from "../core/protocol";
import { VERSION } from "../core/protocol";
import { exportHeaders } from "./har";
import { ExportScratch } from "./scratch";

async function* recordBytes(record: WARCRecord, asset?: Asset) {
  const serializer = new WARCSerializer(record, {
    gzip: false,
    digest: { algo: "sha-256", prefix: "sha256:", base32: true },
  }, asset ? {
    write() { /* The immutable original is already durable; digest pass need not retain bytes. */ },
    readAll: () => assetChunks(asset),
    purge() {},
  } : undefined);
  yield* serializer;
}

function bodyKey(hash: string, url: string, purpose: "request" | "response") {
  return JSON.stringify([hash, url, purpose]);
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

  const db = await database();
  const scratch = await ExportScratch.create();
  try {
  for await (const row of records(session.id)) if (row.event.kind === "http-headers")
    await scratch.put("headers", JSON.stringify([row.tab ?? session.tab, row.event.requestId]), row.at, row.id!, row.event);
  for await (const row of records(session.id)) {
    if (row.event.kind !== "http") continue;
    const e = await exportHeaders(scratch, row.event, row.tab ?? session.tab);
    const target = e.rawUrl;
    const date = new Date(e.started).toISOString();
    const requestBody = e.requestBody ? await db.get("assets", [session.id, e.requestBody]) : undefined;
    const responseBody = e.responseBody
      ? await db.get("assets", [session.id, e.responseBody])
      : undefined;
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
      requestBody ? assetChunks(requestBody) : undefined,
    );
    yield* recordBytes(request, requestBody);
    if (requestBody) await scratch.seen(bodyKey(requestBody.hash, target, "request"));
    if (e.status !== null) {
      const response = WARCRecord.create(
        {
          url: target,
          date,
          type: "response",
          warcVersion: WARC_1_1,
          statusline: `HTTP/1.1 ${e.status} ${e.statusText.replace(/[\r\n]/g, " ")}`,
          httpHeaders: clean(
            e.responseHeaders,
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
        responseBody ? assetChunks(responseBody) : undefined,
      );
      yield* recordBytes(response, responseBody);
      if (responseBody) await scratch.seen(bodyKey(responseBody.hash, target, "response"));
    }
  }

  for await (const row of records(session.id)) {
    if (row.event.kind !== "asset") continue;
    const target =
      row.event.rawUrl ?? row.event.url.origin + row.event.url.path;
    if (
      (row.event.purpose === "request" || row.event.purpose === "response") &&
      await scratch.has(bodyKey(row.event.hash, target, row.event.purpose))
    )
      continue;
    const key = [
      row.event.hash,
      row.event.rawUrl ?? row.event.url.origin + row.event.url.path,
      row.event.mime,
      row.event.purpose ?? "resource",
    ].join("\u0000");
    if (await scratch.seen("resource:" + key)) continue;
    const asset = await db.get("assets", [session.id, row.event.hash]);
    if (!asset) continue;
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
      assetChunks(asset),
    );
    yield* recordBytes(record, asset);
  }
  } finally { await scratch.close(); }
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
