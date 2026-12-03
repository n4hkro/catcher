import type { Endpoint } from "./protocol";

export function brief(text: string | null | undefined, max = 180): string {
  return (text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, "{email}")
    .replace(/\b\d{7,}\b/g, "{number}")
    .replace(/\b[A-Za-z\d_-]{28,}\b/g, "{id}");
}
function safePath(path: string): string {
  return path
    .split("/")
    .map((segment) => {
      let val: string;
      try {
        val = decodeURIComponent(segment);
      } catch {
        return "{encoded}";
      }
      if (
        /[@\s/?#]|[a-f\d]{8}-[a-f\d-]{27,}|\d{7,}|^[a-z\d_-]{24,}$/i.test(val)
      )
        return "{id}";
      return brief(segment, 100);
    })
    .join("/")
    .slice(0, 600);
}
export function endpoint(
  raw: string | null | undefined,
  base?: string,
): Endpoint | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, base);
    if (
      !["https:", "http:", "wss:", "ws:"].includes(u.protocol) ||
      u.origin.length > 300 ||
      u.username ||
      u.password
    )
      return null;
    const hash = u.hash.replace(/^#!?/, "");
    return {
      origin: u.origin,
      path: safePath(u.pathname),
      queryKeys: [...new Set(u.searchParams.keys())]
        .slice(0, 48)
        .map((k) => brief(k, 80)),
      hashRoute: hash.startsWith("/")
        ? safePath(hash.split("?")[0] ?? "").slice(0, 400)
        : null,
    };
  } catch {
    return null;
  }
}
export function webOrigin(raw: string): string {
  const u = new URL(raw);
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
    throw Error("HTTP və ya HTTPS sayt seçin.");
  return u.origin;
}
export function permissionPattern(origin: string): string {
  const u = new URL(webOrigin(origin));
  return u.protocol + "//" + u.hostname + "/*";
}
export function allowedOrigin(
  origins: readonly string[],
  url: string,
): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === "wss:") u.protocol = "https:";
    if (u.protocol === "ws:") u.protocol = "http:";
    return origins.includes(webOrigin(u.href));
  } catch {
    return false;
  }
}
const staticMimes = new Map<string, string>([
  ["application/javascript", "js"],
  ["text/javascript", "js"],
  ["application/ecmascript", "js"],
  ["text/ecmascript", "js"],
  ["text/css", "css"],
  ["image/svg+xml", "svg"],
  ["application/wasm", "wasm"],
  ["application/manifest+json", "webmanifest"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/gif", "gif"],
  ["font/woff2", "woff2"],
  ["font/woff", "woff"],
  ["font/ttf", "ttf"],
  ["font/otf", "otf"],
  ["text/vtt", "vtt"],
]);
export function staticExtension(raw: string, mime: string): string | null {
  try {
    const u = new URL(raw);
    const type = (mime.split(";")[0] ?? "").trim().toLowerCase();
    if (
      !endpoint(raw) ||
      /(?:^|\/)(?:api|attachments?|download|file-storage)(?:\/|$)/i.test(
        u.pathname,
      )
    )
      return null;
    if (
      type === "application/json" &&
      u.pathname.toLowerCase().endsWith(".map")
    )
      return "map";
    return staticMimes.get(type) ?? null;
  } catch {
    return null;
  }
}

/** Offline interpretation accepts API and document bodies regardless of URL path. */
export function representationExtension(raw: string, mime: string): string {
  const type = mime.split(";")[0]!.trim().toLowerCase();
  const binary = new Map([
    ["application/pdf", "pdf"],
    ["application/cbor", "cbor"],
    ["application/msgpack", "msgpack"],
    ["application/x-msgpack", "msgpack"],
    ["application/vnd.apache.arrow.stream", "arrow"],
    ["application/vnd.apache.arrow.file", "arrow"],
    ["application/vnd.apache.parquet", "parquet"],
    ["application/x-parquet", "parquet"],
    [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "xlsx",
    ],
    [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "docx",
    ],
    ["application/vnd.apple.mpegurl", "m3u8"],
    ["application/x-mpegurl", "m3u8"],
    ["application/dash+xml", "mpd"],
    ["application/rss+xml", "rss"],
    ["application/atom+xml", "rss"],
    ["model/gltf+json", "gltf"],
    ["model/gltf-binary", "glb"],
    ["text/csv", "csv"],
    ["text/tab-separated-values", "tsv"],
    ["text/calendar", "ics"],
    ["application/wasm", "wasm"],
  ]);
  if (binary.has(type)) return binary.get(type)!;
  if (type === "application/x-ndjson" || type === "application/ndjson")
    return "ndjson";
  if (type === "application/json" && /\.map(?:[?#]|$)/i.test(raw)) return "map";
  if (type === "application/json" || type.endsWith("+json")) return "json";
  if (type === "application/rss+xml" || type === "application/atom+xml") return "rss";
  if (type === "model/gltf+json") return "gltf";
  if (type === "model/gltf-binary") return "glb";
  if (type === "text/html" || type === "application/xhtml+xml") return "html";
  if (type === "application/xml" || type === "text/xml") return "xml";
  if (staticMimes.has(type)) return staticMimes.get(type)!;
  try {
    return (
      new URL(raw, "https://asset.invalid").pathname.match(
        /\.([A-Za-z0-9]+)$/,
      )?.[1] ?? ""
    );
  } catch {
    return "";
  }
}
