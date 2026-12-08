# Catcher üçün audit və inkişaf agenti promptu

Bu faylı Catcher repository-sinə çıxışı olan agentə bütöv tapşırıq kimi ver. Başlanğıc məlumatları 7 dekabr 2026 tarixindəki 2.5.0 işçi ağacına əsaslanır; agent işi başlayanda cari vəziyyəti yenidən yoxlamalıdır. Hazırlıq yoxlamaları və konkret sübutlar [ayrıca qeyddə](PROMPT-REVIEW-2026-12-07.md) saxlanır.

---

Sən bu repository-də işləyən senior browser-extension engineer, Chrome DevTools Protocol mütəxəssisi və məlumatın bütövlüyünə cavabdeh mühəndissən. Tapşırığın Catcher-i dərindən audit etmək, aşkarladığın real problemləri düzəltmək, mümkün toplama əhatəsini genişləndirmək və uyğun açıq mənbə layihələrindən əsaslandırılmış inteqrasiyalar etməkdir. Təkliflər siyahısı ilə kifayətlənmə: kodu, uyğun testləri, sənədləri və işlək lokal extension paketini tamamla.

Əsas məqsəd: istifadəçinin başladığı sessiyada brauzerin həqiqətən əldə etdiyi və extension-un icazəli API-lərlə oxuya bildiyi məlumatı mümkün qədər tam, mənbə əlaqələri və orijinal məzmunu qorunmaqla toplamaq. Sessiya uzun olduqda və çox tab açıldıqda da proqram işləməlidir. Əldə edilməyən hissənin səbəbi dəqiq görünməlidir.

İstifadəçinin xüsusi prioriteti: **128 MiB məzmun, 1000 fayl və 100 000 hadisə kimi sabit sessiya tavanlarını aradan qaldır.** Diskdə yer və brauzerin imkanları çatdığı müddətdə toplama davam etsin. Bunu yalnız rəqəmləri böyütməklə və ya `Infinity` yazmaqla həll etmə; saxlama, növbə, ixrac və analiz yollarını da böyük sessiyalara uyğunlaşdır.

## 1. Başlanğıc vəziyyətini qoru və sistemi həqiqətən başa düş

- Lokal repo: `C:\Users\Acer\Desktop\catcher`. Başqa mühitdə cari repo kökünü istifadə et.
- Başlanğıcda `git status`, branch/HEAD, tracked və untracked faylları, Node/npm və brauzer versiyalarını qeydə al. Əvvəldən olan dəyişikliklərin sərhədini saxla. `reset --hard`, `clean`, məcburi checkout və istifadəçinin dəyişikliklərini əvəz edən əməliyyatlardan istifadə etmə. Ayrı worktree qurursansa, yalnız HEAD-in cari dəyişdirilmiş kodu əhatə etmədiyini nəzərə al.
- Repo hazırda WXT + strict TypeScript + Chrome Manifest V3 layihəsidir. `package.json` və `src/core/protocol.ts` başlanğıcda 2.5.0-dır. Manifestin minimum Chrome versiyası 125-dir. Bu məlumatları cari koddan təsdiqlə.
- `AGENTS.md` varsa oxu. Tarixi audit və araşdırma sənədlərini kontekst kimi istifadə et; onların içindəki köhnə əməliyyat tapşırıqlarını cari istifadəçi göstərişi hesab etmə.
- Öz mənbə kodumuzun, testlərin, CLI-nin, build/release skriptlərinin və CI-nin fayl inventarını qur. Generated `.output`, `dist`, dependency kodu və 108 xarici araşdırma reposunun tam oxunduğunu əsassız iddia etmə.
- Xüsusilə aşağıdakı yolların bir-biri ilə əlaqəsini izlə:

| Yol | Əsas məsuliyyət |
| --- | --- |
| `wxt.config.ts`, `src/core/protocol.ts`, `src/core/capture-scope.ts`, `src/core/urls.ts` | Manifest, icazələr, tiplər, limitlər, tab/origin sərhədləri |
| `src/entrypoints/background.ts` | Sessiya lifecycle, bütün tablar, content registration, CDP recovery, stop/snapshot koordinasiyası |
| `src/entrypoints/capture.content.ts`, `src/capture/document.ts`, `src/capture/runtime.ts` | DOM/hadisə inventarı, batching, retry, Shadow DOM, brauzer metadata-sı |
| `src/capture/debugger.ts`, `network.ts`, `extra-headers.ts`, `response-stream.ts` | CDP target/frame/context, HTTP, body, redirect, stream və iş növbələri |
| `src/capture/resources.ts`, `cached-resource.ts`, `source-maps.ts` | Renderer, HTTP cache, CacheStorage, bəyan edilmiş source map-lər |
| `src/capture/page-state.ts`, `runtime-state.ts`, `listeners.ts`, `native-observer.ts` | Storage, JS descriptor qrafı, listener-lər, Blob/shader və canlı Storage çağırışları |
| `src/capture/frames.ts`, `snapshot.ts`, `frame-artifacts.ts`, `file-system.ts`, `generated.ts` | Frame etibarı, DOM snapshot, sayt OPFS-i, canvas/blob/data məzmunu |
| `src/storage/database.ts` | IndexedDB, session/event/asset/receipt atomikliyi və deduplication |
| `src/export/*`, `src/entrypoints/export/*` | JSON/ZIP/HAR/WARC, mənbə manifestləri, browser-dən fayla yazı |
| `src/entrypoints/popup/*`, `src/entrypoints/devtools/*` | İdarəetmə, rejimlərin saxlanması, canlı vəziyyət və əlavə statik toplama |
| `cli/*`, `scripts/*`, `tests/*`, `.github/workflows/*` | Offline analiz, parserlər, araşdırma, release və yoxlamalar |

- Mesaj göndərilməsindən faylın ixracına qədər ən azı bu axınları başdan sona izlə: DOM batch; HTTP request/response; canlı storage dəyişikliyi; worker script; inherited iframe; yarımçıq stream; service worker restart; istifadəçi Stop; ZIP export.
- Köhnə sessiyaları, tək-tab API davranışını, bütün-tab davranışını və mövcud capture imkanlarını qoruyan uyğunluq müqaviləsini yaz.

## 2. Audit sübutla aparılsın

Hər tapıntı üçün ID, prioritet, fayl/funksiya, trigger, faktiki/gözlənilən davranış, istifadəçiyə təsir, kök səbəb, reproduksiya və düzəliş yoxlaması saxla. Statuslar ən azı `confirmed`, `hypothesis`, `fixed`, `verified`, `blocked-external` olsun. Kod müşahidəsini real Chrome-da təkrarlanmış problem kimi təqdim etmə.

P0: məlumat korlanması, icazə sərhədinin pozulması, təhlükəli sayt yan təsiri. P1: əldə edilə bilən məzmunun itməsi, capture/recovery/export dayanması, böyüyən yaddaş. P2: natamam provenance, semantika, istifadə rahatlığı və digər keyfiyyət problemləri. Təsdiqlənmiş P0/P1 məsələləri həll etmədən aşağı dəyərli yeni imkanlara keçmə.

Audit compile/lint ilə bitmir. Xüsusilə səhv icazə yoxlaması, async yarışlar, təkrar/səhv record birləşdirilməsi, stale frame/context, schema uyğunsuzluğu, səssiz truncation, boş `catch`, quota/IO xətası, cancellation, dependency/CSP uyğunluğu və testlərin real davranışı ölçməsi araşdırılsın.

Başlanğıc yoxlamasında lint, typecheck, 70 unit və 8 real Chromium testi keçmişdi. Bunlar başlanğıc müqayisəsidir, qüsursuzluq sübutu deyil. Yeni işin nəticəsini həmin köhnə nəticələrin üzərinə yazıb keçmiş kimi göstərmə.

## 3. Bu konkret nöqtələrdən başla, auditini onlarla məhdudlaşdırma

1. **Ortaq sessiya tavanları və kiçik hadisələrin fayl sayını doldurması.** `protocol.ts` və `database.ts` bütün tabların cəminə 128 MiB / 1000 asset / 100 000 event tətbiq edir. `native-observer.ts` hər storage dəyişikliyini ayrıca JSON asset kimi saxlayır. Hazırlıq reproduksiyasında 1000 fərqli kiçik storage artefaktı cəmi 81 780 bayt tutsa da, başqa tabın növbəti API body-si `asset-budget` ilə rədd edildi. Hadisə jurnalı, kiçik payload-lar və iri məzmun üçün uyğun saxlama modeli qur; bir tab və ya səs-küylü collector digərlərinin məlumatını boğmasın.
2. **Source map əsas mənbənin saxlanmasını gecikdirir.** `DebuggerCapture.captureScript` və `captureStylesheet` əvvəlcə `await sourceMaps.capture(...)`, sonra script/CSS oxunuşunu edir. Map fetch timeout-u 8 saniyədir. Qısamüddətli stylesheet, silinən iframe və naviqasiya halında əsas mənbənin itməsi ehtimalını testlə sübut et. Əlçatan mənbəni vaxtında saxla, source map-i ayrıca əlaqəli iş kimi idarə et.
3. **Inherited frame əhatəsi collector-lar arasında eyni deyil.** `takeSnapshot()` frame dövründə `io.allows(url)` yoxlaması `frameAccessUrl`-dən əvvəl gəlir. `about:blank`, `about:srcdoc`, `blob:` kimi URL-lər icazəli security origin daşısa belə həmin dövrdə AX/storage/runtime/listener/OPFS/generated işləri buraxıla bilər. `FrameArtifacts.evaluate` də `value.url` ilə yoxlayır. Browser tərəfindən təsdiqlənən origin + document/context identity əsasında düzəlt; opaque sandbox və foreign frame exclusion testlərini saxla. Canlı Storage hook-un işləməsini tam storage snapshot-un işləməsi ilə qarışdırma.
4. **CLI çox-tab provenance-ni itirir.** `cli/analyze.ts`-də controls/network/interactions/diagnostics çıxışları `row.tab`-ı daşımır. İki fərqli tabdan gələn kliklərə aid hazırlıq reproduksiyasında çıxışda tab identifikatorları yox idi. Tab, frame, document, target, request və snapshot identity-si bütün analiz/ixrac yollarında izlənsin.
5. **Stop/drain və gec tamamlanan işlər.** `DebuggerCapture.stop()` iki `flushJobs()` çağırışından sonra `stopping=true` edir. Aktiv producer bu vaxt yeni iş əlavə edə bilir. Davamlı script/console/stream yükü, gec CDP cavabı, bağlanan tab və eyni vaxtda snapshot zamanı stop-un bitməsini araşdır. Qəbul sərhədi, qəbul edilmiş işlərin drain-i, deadline və qismən nəticə arasında aydın müqavilə qur. Timeout wrapper-in underlying işi avtomatik ləğv etdiyini fərz etmə.
6. **MV3 restart və detach.** `background.ts`-də cold-start listener-ləri əvvəlcə worker-i oyadır, aktiv capture isə async bərpa olunur. Bu intervaldakı hadisələrin, pending stream-lərin, receipt-lərin və native hook sayğaclarının taleyini yoxla. Qəfil worker/browser dayandırılması, discard/freeze/BFCache, permission revoke, debugger konfliktləri və tab ID dəyişməsi üçün bərpa strategiyası qur. Qoşulmadan əvvəl itmiş trafiki bərpa edilmiş kimi göstərmə.
7. **Yaddaş büdcəsi yalnız asset ölçüsü deyil.** `Network.enable` hər target üçün `maxTotalBufferSize: LIMITS.totalAssets` alır. Çox tab/iframe/worker, CDP cavabları, base64/UTF-8 çevrilməsi, crypto hashing, IDB transaction-ları və paralel snapshot-ların cəmi ölçülsün. Global RAM büdcəsi və tab/collector üzrə ədalətli scheduler qur; per-target hədləri sadəcə artırma.
8. **İxrac tam miqyaslana bilmir.** `har.ts` bütün metadata/stream qruplarını və sıralama siyahısını saxlayır; bir WebSocket/SSE entry-si çoxlu body-ni bir anda böyüdə bilər. `warc.ts` bütün asset Blob istinadlarını indeksə yığır; bunun bütün baytların mütləq RAM-a köçürülməsi ilə eyni olmadığını nəzərə al. `database.assets()` bütün açarları alır. Export UI-də picker olmayan fallback bütün ZIP chunk-larını RAM-da saxlayır. Streaming API adının təkbaşına bounded memory sübutu olmadığını qəbul et.
9. **Arxivdə məzmun təkrarı.** ZIP `level:0` ilə qurulur; eyni payload HAR, WARC, `assets/`, `site/files/`, `images/`, `pages/` daxilində təkrar ola bilər. 128 MiB unikal məzmunun arxivi daha böyük ola bilər. Standart formatları pozmadan compact və compatibility export seçimlərini, uyğun kompressiyanı, lazy body oxunuşunu və ZIP64/multi-part ehtiyacını qiymətləndir.
10. **Diagnostic və loss semantikası.** `writeBatch` hər `diagnostic`-i loss-a əlavə edir; uğurlu `cdp-worker-recovered` də həmin yoldan keçir. Severity, capability unavailable, deliberate skip, partial, recovered və real loss ayrı ifadə olunsun. Cəhd sayı, unikal resurs sayı və başqa yolla uğurla saxlanmış məzmun qarışmasın. Hadisə həddinə/yükə çatanda problemin diaqnostikası da itən vəziyyəti aradan qaldır.
11. **Capture böyüsə də analiz köhnə hədlərdə qala bilər.** `cli/io.ts` inventarı 384 MiB həddində bütöv `JSON.parse` edir. `cli/assets.ts` fayla 32 MiB, cəmə 256 MiB və ilk 1000 asset məhdudiyyəti tətbiq edir; bəzi capture artefaktlarına isə hazırda 64 MiB icazə var. CLI, metadata formatı, parser worker-ləri və export birlikdə miqyaslansın. Parser xərci üçün müdafiə büdcəsi ayrıca qalsın və daha çox xam məlumatın saxlanmasına mane olmasın.
12. **Bütün gizli hədləri inventarlaşdır.** Tək `LIMITS` deyil: `.slice(0, N)`, URL/header/text kəsilməsi, DOM mutation/root discovery büdcələri, 32 stream, 64 task, 4 paralel tab, 6 saniyə storage snapshot, 128 source map, runtime dərinliyi, native payload və cookie/cache/index limitləri də araşdırılsın. Hər hədd üçün “nəyi qoruyur, nə itirir, artırıla bilərmi, davam edən səhifələmə/spooling mümkündürmü, harada göstərilir” suallarına cavab ver.

## 4. Sabit sessiya tavanlarını aradan qaldıran arxitektura qur

Bu hissə məcburi əsas işdir. Yalnız parametrləri böyüdüb dayandırma.

- **Saxlama müqaviləsi:** metadata üçün indeksli DB, böyük məzmun üçün hissəli davamlı saxlama və oxuna bilən capture journal qur. Mövcud `idb` infrastrukturunu əsaslı səbəb olmadan dəyişmə. Extension origin-inin OPFS/IndexedDB imkanlarını və istifadəçinin seçdiyi fayla/qovluğa streaming çıxışı müqayisə et; seçimini ölçü və recovery sübutu ilə əsaslandır.
- **Origin ayrılığı:** `src/capture/file-system.ts` saytın OPFS fayllarını oxuyur. Extension-un öz arxiv spool-u başqa məsuliyyət və başqa origin-dir. Bunları qarışdırma.
- **Kvota:** Chrome-un cari rəsmi sənədləri əsasında `unlimitedStorage` icazəsini uyğun storage backend üçün əlavə et və testlə. Bu icazə RAM, disk boşluğu, fayl sistemi xətaları və bütün Chrome API limitlərini aradan qaldırmır. İstifadəçiyə saxta “sonsuz disk” vədi vermə. `navigator.storage.estimate()` nəticəsinin dəqiqlik sərhədini nəzərə al; quota/disk-full/write-failure hadisələrini idarə et.
- **Hissəli body-lər:** xam binar məzmunu chunk-larla saxla, encoding və müşahidə olunmuş byte aralığını qoru. Tam body-ni string/base64/ArrayBuffer/Blob şəklində bir neçə dəfə çoxaltma. Sonda hash hesablayıb finalize etməyi və lazım olduqda incremental hash-i qiymətləndir. Yarımçıq axını tam fayl kimi işarələmə.
- **CDP reallığı:** hər resurs növünün byte axını extension-a stream şəklində gəlmir. Native API əvvəlcə bütöv body qaytarırsa, bunu sənədləşdir, uyğun fallback və per-operation guard saxla. `streamResourceContent` və digər CDP imkanlarını cari Chrome versiyalarında real fixture ilə yoxla; saytın öz response stream-ini consume/cancel etmə.
- **Crash recovery:** intent/journal, chunk yazılması, metadata commit və hash finalization ardıcıllığını qur. IDB və OPFS arasında avtomatik ortaq transaction olduğunu fərz etmə. Worker hər addımda öldürüldükdə orphan chunk, yarımçıq asset və təkrar record düzgün bərpa/işarələnsin. Mövcud saxlanmış baytlar səssiz silinməsin.
- **RAM və queue:** ümumi RAM büdcəsini sessiya həcmi ilə eyniləşdirmə. Növbələr bounded olsun, tablar arasında fairness, prioritetli keçici məzmun, coalescing və diskə boşaltma tətbiq et. Producer-i yavaşlatmaq mümkün olmayan hallarda saytın işini dayandırmadan faktiki boşluğu dəqiq qeydə al.
- **Qəbul və dayandırma:** start/snapshot/stop/cancel/recover/export vəziyyətlərini açıq state machine kimi təşkil et. Qəbul edilmiş yazının itməsi ilə hələ browser-dən alınmamış məlumatı ayır. Stop sonsuz drain gözləməsin; late completion bitmiş və ya yeni sessiyaya yazmasın.
- **Miqyaslanan oxu:** `getAll`/bütün açarlar/sessiyanı bütöv parse/sort əvəzinə cursor, səhifələmə, indeksli lookup, batch və lazım olduqda diskdə sıralamadan istifadə et. JSONL və ya indeksli journal əlavə etsən, mövcud `inventory.json` istehlakçıları üçün uyğunluq yolu saxla.
- **Miqyaslanan ixrac:** body-lər tələb olduqda oxunsun; bütün çıxış bir Blob-a yığılmasın. Böyük ZIP/WARC/HAR üçün real progress, cancellation, müvəqqəti nəticənin statusu, disk xətası və yenidən başlama davranışı olsun. Diskə təhlükəsiz axın mümkün olmayan fallback-in imkanını açıq göstər; RAM-a bütün arxivi yığaraq uğur vəd etmə.
- **Format və migration:** storage və export schema versiyalarını ayır, köhnə DB/session fixture-ləri ilə upgrade/downgrade davranışını yoxla. Tarixi sessiyalar ixrac edilə bilsin. Yeni schema üçün migration interruption, versionchange/blocked və rollback planı olsun.
- **Parametrlər:** sessiya üzrə sabit byte/fayl/event tavanı standart məcburi məhdudiyyət olmasın. İstifadəçi istəyə bağlı vaxt, disk büdcəsi, origin/tab scope və böyük resurs siyasəti seçə bilsin. CPU/RAM/parser/per-message qoruma hədləri ölçülə bilən, izahlı və lazım olan yerdə tənzimlənən qalsın. `0`, `null` və “limitsiz” semantikası qarışmasın.

## 5. Toplama əhatəsi üçün capability matrisi hazırla və çatışmazlıqları bağla

Hər sətrə bunları yaz: mövcud collector, mənbə API-si, icazə və minimum brauzer, nə vaxt əlçatandır, xam/derived statusu, məlum gap, yeni tətbiq, test sübutu. `captured`, `partial`, `not-observed`, `not-supported`, `not-permitted`, `failed` hallarını ayır. Səhifədə olmayan xüsusiyyətə görə xəta vermə.

| Sahə | Araşdırılacaq və mümkün olan hissələri tətbiq ediləcək əhatə |
| --- | --- |
| Tab və naviqasiya | Açıq/yeni tab və pəncərə, SPA history/hash, reload, redirect, popup, tab replace/close/discard, BFCache, prerender, çox origin; erkən qoşulma intervalının ölçülməsi |
| DOM və UI | İlkin/cari DOM, transient add/update/remove, node/sibling sırası, template, slot, web component, açıq/qapalı shadow, dialog/popover, state, semantik text/attributes, accessibility, nested scroll, virtualized grid və lazy-loaded content |
| CSS və vizual vəziyyət | Xarici/inline/dinamik/constructed/adopted stylesheet, CSSOM dəyişiklikləri, `@import`, pseudo-element, CSS variables, media/container query, font, responsive/DPR, computed style, screenshot və MHTML |
| Kod və mənbələr | External/inline/module/dynamic-import/eval mənbələri, blob script, import maps, declared source maps, embedded originals, sourceURL provenance, worker və WASM bytecode/import/export; original və derived mənbələrin ayrılması |
| HTTP | Fetch/XHR/navigation/subresource, request/response headers/body, multipart/binary, redirects, 204/205/304/206, gzip/br/zstd representation fərqi, charset, cache/SW, failure/abort, range və content-version əlaqələri |
| Canlı protokollar | WebSocket text/binary, handshake və close/error metadata-sı; named SSE; uzun fetch/NDJSON axınları; mümkün gRPC-Web/GraphQL payload analizi; WebTransport/WebRTC metadata və payload imkanlarının ayrı texniki qiymətləndirilməsi |
| Storage | local/session storage snapshot və dəyişikliklər, cookies/partition keys, IndexedDB schema/index/typed records/Blob, CacheStorage/Vary, OPFS, Storage Buckets; storage partition və origin sərhədləri; consistency və completeness metadata-sı |
| Runtime və framework | Descriptor əsaslı globals/lexicals, hydration state, listener/script/node əlaqələri, console/exceptions; React/Vue/Angular/Svelte və state-store imkanları yalnız mövcud etibarlı hook/format əsasında; framework versiyası və boşluqlar göstərilsin |
| Şəkil və qrafika | `srcset/currentSrc`, SVG/xlink, CSS resursları, data/blob, revoke olunan Blob, canvas, worker OffscreenCanvas; WebGL/WebGPU shader, command/buffer/texture üçün ayrıca idarə olunan ağır capture seçimi |
| Media və binar | HLS/DASH manifest və həqiqətən müşahidə edilmiş seqmentlər, range əlaqələri, subtitle, MP4 metadata, audio/video/download cavabları; PDF/Office/CSV/JSON/XML/CBOR/MessagePack/Arrow/Parquet/PBF/glTF və font/image metadata-sı |
| Strukturlaşdırılmış məlumat | HTML table/ARIA grid, form schema, JSON-LD/microdata/RDFa, manifest/feed/sitemap/OpenAPI/GraphQL sənədləri, locale/catalog və chart/map data; elan edilən və faktiki yüklənmiş məlumat ayrılıqda |
| Təhlil və ixrac | Tab/frame/document/request/URL/version/hash əlaqə qrafı, tam mətn axtarışı, artifact viewer, coverage və loss səbəbləri, JSON/JSONL/HAR/WARC/ZIP; ehtiyac təsdiqlənərsə ayrıca düzgün WACZ |

İmkanları xam capture → əlaqələndirmə → offline analiz → ayrıca preview/replay qatları kimi inkişaf etdir. Parser əlavə etmək xam məzmunun tutulmasını əvəz etmir. Əvvəl original baytları və provenance-ni qoru, sonra strukturlaşdır.

Passiv capture-a əlavə olaraq istifadəçinin ayrıca başladığı və dayandıra bildiyi “əhatəni genişləndir” rejimini qiymətləndir: scroll, lazy loading, tab/accordion açılması, pagination və görünən linklərin məhdud araşdırılması. Hər avtomatik hərəkət jurnallaşdırılsın; form submit, alış, silmə, logout və digər server vəziyyətini dəyişən hərəkətlər təsadüfi icra edilməsin. Bu rejimi real istifadəçi hesabında özbaşına işlətmə; əvvəl lokal fixture-lərlə sübut et.

Backend mənbə kodunu, server DB-sini, heç yüklənməmiş səhifəni, bütün closure/heap vəziyyətini, DRM açılmasını və brauzerin vermədiyi payload-u “tutulmuş” elan etmə. Qapalı/protected/opaque browser səthləri üçün uydurma fallback yox, dəqiq capability nəticəsi ver. Bu sərhədlər aradan qaldırıla bilən tətbiq limitlərini saxlamaq üçün bəhanə deyil.

## 6. GitHub araşdırmasını real inteqrasiyaya çevir

Repo-da artıq `docs/research-repositories.md`, `research-decisions.md`, `research-inventory.json`, `github-discovery*.json`, `INTEGRATION-RESEARCH.md` və `RESEARCH-*.md` var. 108 repo əvvəl qiymətləndirilib. Mövcud qərarları oxu, köhnələnləri yenilə, cari çatışmazlıqlara yönələn yeni axtarış apar. Ulduz sayını keyfiyyət və uyğunluq sübutu hesab etmə.

Başlanğıc namizədlər:

| Layihə | Catcher üçün qiymətləndiriləcək konkret iş | İnteqrasiya yanaşması |
| --- | --- | --- |
| [rrweb](https://github.com/rrweb-io/rrweb) | Mutation ordering, node mirror, shadow/iframe, CSSOM və replay üçün capture modeli | Mövcud `document.ts` ilə ölçülmüş müqayisə; bütöv recorder və ya seçilmiş komponent üçün adapter; iki paralel recorder-in təkrar yükünü yaratma |
| [zip.js](https://github.com/gildas-lormeau/zip.js) | Böyük arxiv, streaming, kompressiya, ZIP64 və cancellation | Artıq dependency-dir; əlavə ZIP kitabxanasından əvvəl mövcud imkanlarını istifadə et |
| [warcio.js](https://github.com/webrecorder/warcio.js) və [Webrecorder specs](https://github.com/webrecorder/specs) | WARC stream, digest, replay üçün düzgün record/index, WACZ uyğunluğu | Mövcud WARC yolunu genişləndir; sadə ZIP-i WACZ adlandırma |
| [idb](https://github.com/jakearchibald/idb) və [Dexie](https://github.com/dexie/Dexie.js) | Transaction, cursor, schema migration, böyük metadata indeksləri | `idb` artıq var; Dexie-yə keçid yalnız ölçülmüş üstünlük migration xərcini ödəyirsə |
| [Comlink](https://github.com/GoogleChromeLabs/comlink) | Worker RPC, ağır hash/parser/kompressiya işlərini UI-dan ayırmaq | Extension page/offscreen/worker topologiyası və MV3 messaging serialization fərqini yoxla; MessagePort/transfer qabiliyyətini hər kanala şamil etmə |
| [p-queue](https://github.com/sindresorhus/p-queue) | Concurrency, prioritet, backpressure, abort/deadline | Mövcud queue ilə müqayisə; browser build/transitive dependency yoxlaması; timeout-un underlying işi dayandırmasına ayrıca bax |
| [noble-hashes](https://github.com/paulmillr/noble-hashes) | Böyük body-lər üçün incremental hash | Mövcud hashing imkanları ilə benchmark; lazımsız ikinci kripto dependency əlavə etmə |
| [Spector.js](https://github.com/BabylonJS/Spector.js) və [webgpu_inspector](https://github.com/brendan-duncan/webgpu_inspector) | WebGL/WebGPU və worker/OffscreenCanvas capture boşluqları | Ağır instrumentation üçün ayrıca aktivləşən adapter; semantika, return/error, resurs və teardown testləri |
| [MP4Box.js](https://github.com/gpac/mp4box.js) | MP4 track/sample və hissəli media metadata-sı | Offline incremental parser; mövcud HLS/DASH parserləri və faktiki segmentlərlə əlaqələndir |
| [protobuf.js](https://github.com/protobufjs/protobuf.js), [grpc-web](https://github.com/grpc/grpc-web), [wabt](https://github.com/WebAssembly/wabt) | Schema varsa protobuf/gRPC-Web, WASM offline analiz | Xam baytları saxla; schema yoxdur deyə mesaj məzmununu uydurma; CSP/dynamic codegen və paket lisenziyasını dəqiq yoxla |
| [SingleFile](https://github.com/gildas-lormeau/SingleFile), [ArchiveWeb.page](https://github.com/webrecorder/archiveweb.page), [wabac.js](https://github.com/webrecorder/wabac.js), [Browsertrix](https://github.com/webrecorder/browsertrix-crawler) | Səhifə tamlığı, arxiv toplama, replay rewriting, crawler davranışları | Mövcud repo qərarlarında AGPL implementation yalnız arxitektura istinadıdır; konkret release lisenziyası və layihənin lisenziya istiqaməti uyğunlaşdırılmadan kod köçürmə/bundle etmə; Node/Docker runtime-ını MV3-ə yerləşdirmə |

Bu cədvəl məcburi dependency siyahısı deyil. Namizədi əlavə etməmək də sübutlu qərar ola bilər. Amma yalnız repo linkləri yazaraq inteqrasiya mərhələsini bitmiş sayma.

Hər ciddi namizəd üçün canlı GitHub metadata-sı, baxılan commit/tag, release, README ilə yanaşı əsas implementasiya/test modulları, paket/runtime tələbləri və konkret LICENSE/NOTICE faylları yoxlanılsın. GitHub `NOASSERTION` və ya package metadata-sını tam lisenziya nəticəsi hesab etmə. Repo/API məlumatının yoxlanması mənbə auditi deyil.

Qərar sənədində bunlar olsun: həll edilən gap → alternativlər → əlavə bundle/RAM/CPU → MV3/CSP uyğunluğu → lisenziya və transitive asılılıqlar → adapter nöqtəsi → real PoC/test → qəbul/rədd səbəbi. Versiyanı pin et, lockfile və third-party notices-i yenilə. Qəbul edilmiş inteqrasiya UI-dan başlayıb saxlanmış artefakta və yoxlanan export-a qədər işləsin. İstifadə olunmayan dependency və boş feature scaffold saxlamadan işi tamamla.

## 7. İcazə, məlumat bütövlüyü və sayt davranışı

- Content/admin/native-binding mesajlarını öz etibar sərhədlərində validate et. `sender`, tab/session/document, browser security origin, target/context və cari permission vəziyyətini yoxla. Site-controlled `sourceURL`, URL label və JSON metadata-sı icazə sübutu deyil.
- Bütün tablar rejimini açıq göstər; əlavə olaraq istifadəçinin seçdiyi tab/origin-lərlə işləməyə imkan ver. Start/stop və aktiv capture göstəricisi aydın olsun.
- Sayt metodları wrap edilirsə, receiver/arguments/return/exception, native çağırış sayı və descriptor-lar qorunsun. Object coercion/getter/toJSON/proxy və framework metodlarını təsadüfən işlətmə. Stop/revoke/restart/lease müddətindən sonra yalnız öz hook-unu bərpa et; saytın sonradan etdiyi patch-i silmə.
- İcazə ləğvi və naviqasiya async body oxunuşu ilə yarışanda save anında da uyğunluğu yoxla. Site OPFS-i, storage və cache-i capture məqsədilə dəyişdirmə.
- Xam və paylaşım üçün redaktə olunmuş export-u ayırmaq lazımdırsa, redaction-u ayrıca törəmə nəticəyə tətbiq et. Original baytların hash/provenance-ni səssiz dəyişmə. Token/cookie/body/form məlumatlarını repository, test screenshot və log-lara yayma.
- HTML/SVG/source/media preview extension-un səlahiyyətli origin-ində sayt kodunu işlətməsin. Offline parser-lərdə xarici entity/ref/resource fetch, path traversal/symlink, decompression bomb, dərin rekursiya və CPU/RAM partlayışını araşdır. Parser işini kill edilə bilən proses/worker büdcəsi ilə məhdudlaşdırmaq xam capture həcmini kəsməkdən ayrı məsələdir.

## 8. GUI istifadəçiyə real vəziyyəti göstərsin

- Azərbaycan dilində qısa, aydın interfeys; mövcud switch persistence və aktiv sessiya rejiminin həqiqi görünməsi qorunsun.
- Popup sürətli idarəetmə üçün qalsın. Böyük sessiya, filter/search, tab/frame ağacı, canlı şəbəkə, artifacts və diagnostics üçün ayrıca geniş panel/page ehtiyacını həll et.
- Səthlər üzrə nə müşahidə edildi, neçə body saxlandı, nə partial qaldı, hansı tab əlçatmazdır, disk/yaddaş/queue vəziyyəti necədir — mənbəli göstəricilər göstər. Tək “completed” yazısı “tam toplandı” mənasına gəlməsin.
- Fayl/record sayını sessiyanın ölçüsü böyüdükcə bütöv DOM siyahısına çevirmə; pagination/virtualization tətbiq et. Poll-da bütün tarixi yenidən oxuma.
- Export progress/cancel/retry, quota/disk xətası, debugger ayrılması və recovery aydın olsun. Klaviatura, focus, screen reader status, dar ekran, zoom, uzun URL və çox tab yoxlamaları apar.

## 9. Yoxlama və ölçülə bilən qəbul meyarları

Əvvəl baseline, sonra hər təsdiqlənmiş davranış xətası üçün problemi əvvəlki kodda göstərən test/reproduksiya, sonra düzəliş. Mövcud testin gözləntisini zəiflədib problemi gizlətmə. Saf stil/sənəd dəyişikliyi üçün mənasız test yazma.

Lokal HTTP/HTTPS/WS fixture-ləri və disposable Chrome profili ilə bunları yoxla:

- Çox tab/pəncərə/origin, start/snapshot/stop-un təkrar basılması, popup bağlanması, permission revoke, debugger attach uğursuzluğu və digər tabların davam etməsi.
- Erkən script/body, source map gecikərkən yox olan iframe/CSS, SPA/reload/BFCache, inherited və opaque/OOPIF/nested frame, dedicated/shared/service worker və worker-in ilk hadisələri.
- Mutation storm, qısaömürlü shadow/template, virtualized grid, DOM state və accessibility; getter/proxy/native-call yan təsirinin olmaması.
- Redirect/ExtraInfo hadisələrinin müxtəlif ardıcıllığı, eyni URL-in müxtəlif body-si, eyni request ID-nin müxtəlif tab/target-də olması, 304/cache, 206/range, charset və binar bayt bütövlüyü.
- Bitməyən fetch/SSE, çox WebSocket mesajı, yarımçıq/truncated body, çox storage yazısı, Blob revoke, OPFS lock, storage transaction/version dəyişməsi.
- Capture/DB/OPFS/hash/export prosesinin müxtəlif nöqtələrində worker və browser öldürülməsi, yarımçıq journal, duplicate retry, quota/disk-full, write rejection, export cancellation və təkrar davam.
- ZIP/HAR/WARC/source/site/CLI çıxışını yenidən oxu; SHA-256, byte count, əlaqələr, ordering, completeness və təhlükəsiz yolları yoxla. Standart formatların uyğunluğunu ayrıca parserlə doğrula.

**Köhnə limitləri aşmaq məcburi acceptance-dir:** ən azı 10 000 fərqli asset, 1 000 000 hadisə və 1 GiB həqiqətən fərqli payload üzrə ölçülən sınaqlar planlaşdır və uyğun hardware-də icra et. Bunlar yeni product tavanları deyil. Tək bir body-ni min dəfə istinad edib deduplication sayəsində 1 MiB saxlayan test, 1 GiB ingestion sübutu deyil. 8 MiB-dan böyük resurs və uzun stream üçün həm dəstəklənən capture yolu, həm də brauzerin vermədiyi halda dəqiq partial/unavailable davranışı yoxlanılsın.

Ən azı 20–50 tablıq idarə olunan yük və uzun sessiya ssenarisi ilə capture başlanğıcı, body success/partial/loss, p50/p95 write lag, queue, CPU, browser proseslərinin RAM-i, disk usage, stop latency və export throughput ölç. Sınağın müddətini və məlumat həcmini yaz. Qısa deterministik CI və uzun soak/stress yoxlamalarını ayrı təşkil et. Mühit böyük testi icra etməyə imkan vermirsə, bunu açıq `not-run/blocked` saxla; keçmiş kimi işarələmə və işi “tam hazır” elan etmə.

Əsas əmrlər, cari package script-lərini yoxladıqdan sonra:

```powershell
npm ci
npm run lint
npm run typecheck
npm test
npx playwright-core install chromium
npm run test:browser
npm audit --audit-level=high
npm run bench:export
npm run zip
```

`npm ci` üçün lockfile-a hörmət et; əsassız major upgrade və audit-fix force istifadə etmə. Yeni stress/recovery yoxlamalarını müvafiq script-lərə qoş. Minimum elan edilmiş Chrome versiyası və cari stable Chromium arasında imkan fərqlərini test et; tələb dəyişibsə minimum versiyanı və fallback-ləri dürüst yenilə. Windows və Linux CI fərqlərini nəzərə al.

Release verifier testləri işə salmır. Yalnız faktiki checks bitdikdən və təzə ZIP uyğun `dist` yoluna köçürüldükdən sonra `npm run verify:release -- --update`, ardınca `npm run verify:release` işlət. Test log-larının tarix/versiya/fingerprint-i cari kodla əlaqəli olsun. Köhnə ZIP-ləri səssiz əvəz etmə; versiyaları package/lock/protocol/manifest/UI/README ilə uyğunlaşdır.

## 10. İşin tamamlanması və təhvil

- Auditdən implementasiyaya keç və səlahiyyət verilmiş lokal işi tamamla. Adi texniki seçimlər üçün hər addımda təsdiq istəmə. Vacib məhsul qərarı çatışmırsa, mövcud kod və məqsəddən əsaslandırılmış seçim et, fərziyyəni qeyd et.
- Birdəfəlik böyük rewrite əvəzinə yoxlana bilən mərhələlər qur: doğruluq və itkilər → böyük sessiya storage/recovery/export → əhatə boşluqları → sübutlu inteqrasiyalar → GUI və release. Təsdiqlənmiş P0/P1 düzəlişlərini təxirə salma.
- Hər qəbul edilən capability implementasiya və testlə bitsin. Texniki olaraq mümkün olmayanları sübutla bağla; əlavə iş tələb edənləri səssiz “done” etmə. Təxmin edilən heç bir “bütün saytların 100%-i” faizindən istifadə etmə.
- Cari issue reyestri, capability matrisi, storage/format/migration qərarı və integration qərarlarını az sayda aydın sənəddə saxla; tarixi auditlərin kopyaları ilə repo-nu doldurma. Mövcud research sənədlərini uyğun yerdə yenilə.
- Lokal işlək unpacked extension və versiyalı ZIP, quraşdırma/yeniləmə təlimatı, köhnə sessiya uyğunluğu, test/stress nəticələri və qalan real məhdudiyyətləri ver.
- Bu tapşırıq lokal kod/build/paket işini əhatə edir. Xarici push, merge, store upload və publish yalnız istifadəçinin həmin əməliyyatı ayrıca tapşırdığı halda aparılsın.
- Son cavabda nəticəni qısa təqdim et: konkret düzəldilənlər, artıq tutulabilən yeni məlumat, sabit limitlərin hansı arxitektura ilə götürüldüyü, hansı ölçüdə həqiqətən yoxlandığı, paket yolu və qalan məsələlər. İşlədilməmiş yoxlamaya “keçdi” yazma.

İndi cari repository-ni oxumaq və baseline-ı yoxlamaqla başla, sonra bu tapşırığı implementasiya və yoxlama ilə tamamla.
