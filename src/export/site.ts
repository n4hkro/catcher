import type { Evidence, Session } from "../core/protocol";
import { representationExtension } from "../core/urls";
import { records } from "../storage/database";
import { textStream } from "./streams";

type Artifact = Extract<Evidence, { kind: "asset" }>;
const sitePurposes = new Set(["resource", "response", "cache-response", "script", "stylesheet", "source-map"]);
function component(value: string, length = 48) {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .slice(0, length).replace(/[. ]+$/g, "") || "_";
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? "_" + cleaned : cleaned;
}

/** Portable relative paths, with a content suffix preserving response versions. */
export function sitePath(artifact: Artifact) {
  if (!sitePurposes.has(artifact.purpose ?? "resource")) return null;
  if (!/^[a-f0-9]{64}$/.test(artifact.hash)) return null;
  const raw = artifact.rawUrl ?? artifact.url.origin + artifact.url.path;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!["https:", "http:"].includes(url.protocol)) return null;
  const parts = url.pathname.split("/").filter(Boolean).map((part) => {
    try { return component(decodeURIComponent(part)); } catch { return component(part); }
  });
  if (url.pathname.endsWith("/") || !parts.length) parts.push("index");
  const filename = parts.pop()!;
  const extension = artifact.purpose === "source-map" ? "map" : representationExtension(raw, artifact.mime);
  const suffix = /^[a-z\d]{1,10}$/i.test(extension) ? "." + extension.toLowerCase() : ".bin";
  // Bound directory depth and component length for Windows extraction. The
  // full original URL is always retained in the accompanying JSONL manifest.
  const directories = parts.slice(0, 2).map((part) => component(part, 16));
  const stem = filename.replace(/\.[a-z\d]{1,10}$/i, "").slice(0, 36) || "index";
  return ["site", "files", component(url.host, 32), ...directories,
    stem + "__" + artifact.hash + suffix].join("/");
}

export function siteManifest(session: Session, compact = false) {
  async function* lines() {
    for await (const row of records(session.id)) {
      if (row.event.kind !== "asset") continue;
      const file = sitePath(row.event);
      if (!file) continue;
      yield JSON.stringify({ at: row.at, source: row.source, tab: row.tab ?? session.tab, document: row.document,
        rawUrl: row.event.rawUrl ?? null, url: row.event.url, purpose: row.event.purpose ?? "resource",
        mime: row.event.mime, bytes: row.event.bytes, sha256: row.event.hash,
        provenance: row.event.label ?? null, file: compact ? "assets/" + row.event.hash : file,
        asset: "assets/" + row.event.hash, complete: row.event.complete ?? true }) + "\n";
    }
  }
  return textStream(lines());
}

export const archiveReadme = `Catcher — saytın toplanmış faylları

site/manifest.jsonl hər faylın ilkin URL-ni, məzmun hash-ini, mənbəyini və yolunu göstərir.
site/files/ HTML, JavaScript, CSS, şəkil, şrift, API və keş cavablarını saxlayır.
Eyni URL-in müxtəlif cavabları ayrı hash-lərlə saxlanır. Fayllar dəyişdirilmir.
Bu qovluq tətbiqin tam offline replay-i deyil; linklər və kodda URL-lər ilkin haldadır.

pages/ səhifənin brauzerdən alınmış MHTML surətləridir; images/ şəkillərdir.
storage/ localStorage, sessionStorage, IndexedDB qeydləri, cookie-lər və CacheStorage indeksləridir.
IndexedDB obyektləri $type/$id/$ref ilə tiplərini və dövri istinadlarını qoruyur;
binary və Blob/File baytları base64-dür. complete:false və Truncated itkiləri göstərir.
CacheStorage indeksində body hash-i assets/ qovluğundakı cavaba bağlanır.
OPFS indeksində path massivləri və body hash-ləri var; fayllar storage/opfs/files/<hash> yolundadır.
generated/ canvas PNG-ləri və DOM-da istinad edilən blob/data resurslarıdır.
Başlanğıcdan izlənmiş blob-lar URL dərhal ləğv edilsə belə generated/ qovluğunda saxlanır.
runtime/state/ JavaScript global və lexical vəziyyətinin descriptor qrafıdır; $ref obyektlərə bağlanır.
Getter, toJSON, store metodları və closure-lar çağırılmır; complete:false büdcə və dəstəklənməyən tipləri göstərir.
runtime/listeners/ DOM hadisə dinləyicilərini backendNodeId, scriptId və sıfırdan başlayan sətir/sütunla əlaqələndirir.
runtime/shaders/ müşahidə edilmiş GLSL/WGSL mənbələridir; GPU command/texture replay-i deyil.
http-headers hadisələri gecikən real CDP ExtraInfo başlıqlarını sorğu ID-si ilə bağlayır;
HAR/WARC həmin başlıqları birləşdirir, HAR wireStatus-u renderer statusundan ayrıca saxlayır.
CATCHER_GENERATED_STATE_V1 snapshot-u element indeksini və body hash-ini saxlayır.
Bu element indeksi həmin snapshot-un DOM traversal sırasıdır, CDP node ID-si deyil.
site/files/ daxilində bəyan edilmiş source map-lər .map faylı kimi də saxlanır.
sources/<map-hash>/ yalnız map-in sourcesContent daxilində verdiyi original kod fayllarıdır.
Hər map üçün manifest.json original adları və çıxarılmamış mənbələrin səbəbini saxlayır.
Bitməyən fetch axınının müşahidə edilmiş byte-ları HAR/WARC-da partial kimi işarələnir.

inventory.json tam hadisə tarixçəsi və asset metadatasıdır.
network.har, archive.warc və streams.jsonl şəbəkə və canlı mesaj tarixçəsidir.
coverage.json alınmayan məlumatı, ölçü hədlərini və origin əhatəsini göstərir.
assets/ orijinal saxlanmış byte-lardır; SHA-256 ilə təkrarsızlaşdırılıb.
`;
