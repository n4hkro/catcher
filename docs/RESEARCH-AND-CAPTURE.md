# Catcher: 108 reponun qiymətləndirilməsi və dərin toplama

Cari buraxılış və yoxlama nəticələri [quraşdırma və build təlimatında](../README.md), [2.5.0 GUI qeydlərində](TABS-AND-UI-2.5.0.md) verilir. [2.4.8 toplama düzəlişləri](CAPTURE-FIXES-2.4.8.md), [6 dekabr tam auditi](AUDIT-2.4.7.md) və aşağıdakı 2.4.1 araşdırma nəticələri tarixçədir.

4 dekabr 2026 · Catcher 2.4.1. Mənbə: `catcher-research-repos` qovluğundakı əvvəlki 97 və yeni araşdırmadan əlavə edilən 11 checkout — birlikdə 108 repo. [Yeni GitHub araşdırması, seçimlər və tətbiqlər](RESEARCH-2.4.md). Əvvəlki qiymətləndirmə [bu sənəddə](research-decisions.md), bütün checkout-ların əsas modulları və fərdi qərarları [108 sətirlik cədvəldə](research-repositories.md), SHA-256 izləri və kod sübutları [inventarda](research-inventory.json) saxlanır.

Qiymətləndirmə 273 seçilmiş əsas modul üzərində statik arxitektura və inteqrasiya təhlilidir. Üç import addımına qədər 2367 əlaqəli modul avtomatik izlənib; 108 981 faylın inventarı, yaxın package asılılıqları, README izləri və test yolları da qeydə alınıb. Böyük monorepoların bütün faylları, commit tarixçələri, bütün asılılıqları və öz test dəstləri tam audit olunmayıb. Mənbə sətirlərinin sayı inventar ölçüsüdür; bütün sətirlərin əl ilə yoxlanması iddiası deyil. İşləkliyin yoxlanması Catcher-in öz testləri və real Chromium extension sessiyaları üzərində aparılıb.

## Seçilən yanaşmalar və nəticə

| Mənbə                                                                                    | Seçimin səbəbi                                                                                               | Catcher-də tətbiq                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChromeDevTools/devtools-protocol və rəsmi Chrome extension nümunələri                    | Manifest V3-də brauzerin gördüyü cavabları, mətn/binar fərqini və frame sessiyalarını birbaşa müşahidə etmək | `capture/debugger.ts`, `capture/network.ts`: ayrıca dərin rejim, cavab və sorğu gövdələri, redirects, cache/SW bayraqları, iframe sessiyalarının ayrılması, bağlantı və worker lifecycle                      |
| rrweb                                                                                    | Sabit node identifikatorları, dəyişiklik sırası, köklərin izlənməsi və periodik tam vəziyyət                 | Mövcud collector genişləndirildi: əvvəlki sibling, mətn dəyişiklikləri, sonradan yaradılmış açıq Shadow DOM-un tapılması, ayrılmış köklərin təmizlənməsi. Qapalı shadow ağacları dərin DOM snapshot-da alınır |
| Playwright və dom-accessibility-api                                                      | Görünən HTML-dən əlavə semantik ad, təsvir, frame sərhədləri və real brauzer yoxlaması                       | Əlçatan adın `aria-labelledby` üstünlüyü, təsvir, ARIA grid-in elan edilən/müşahidə edilən sətirləri, brauzerin AX ağacları və Chromium inteqrasiya sınaqları                                                 |
| Chrome DevTools HAR ixracı                                                               | Sorğu başına məzmun, timing, yönləndirmə addımları və canlı mesajlar                                         | `export/har.ts`: mətn və base64 cavablar, POST məzmunu, dəqiq query variantları, WebSocket/SSE genişlənmələri, təkrarlanan webRequest/CDP qeydlərinin ayırd edilməsi və axınla ixrac                          |
| warcio.js                                                                                | Standart WARC record-ları, payload digest-ləri və axınla serializasiya                                       | `export/warc.ts`: HTTP request/response cütləri, əlaqəli record ID-ləri, natamam body üçün `WARC-Truncated`, brauzerin açdığı cavaba uyğun encoding və uzunluq başlıqları                                     |
| zip.js və idb                                                                            | Böyük sessiyalar üçün axınla çıxış, atomik yazılar və məzmuna görə təkrarsız saxlama                         | Mövcud infrastruktur saxlanıldı; sessiya dayandırılarkən gözləyən dərin toplama yazıları tamamlanır; ZIP bütün sessiyanı bir nəhəng JSON sətrinə yığmır                                                       |
| Babel, es-module-lexer, CSS Tree, trace-mapping, Readability və seçilmiş format parserləri | Sayt kodunu icra etmədən təhlil və orijinal faylların saxlanması                                             | Offline analiz genişləndirildi: CSS selector/rəng/font inventarı, HTML structured-data/form/link metadata-sı, NDJSON, CBOR, HLS, DASH, iCalendar, RSS/Atom və glTF/GLB strukturu. Literalın mövcudluğu işlək endpoint sübutu sayılmır |
| SingleFile, ArchiveWeb.page və wabac                                                     | Səhifəni saxlamanın və replay-in sərhədlərini göstərən güclü arxitekturalar                                  | AGPL tətbiq kodu köçürülmədi və dependency kimi əlavə edilmədi. Brauzerin öz DOM/MHTML/screenshot API-ləri ilə ayrıca tətbiq yazıldı; tam replay mühərriki əlavə olunmayıb                                    |

`finder`, axe-core, Lighthouse və HTTP/CSS/Resource Timing standartları selector, cədvəl, timing və cavab semantikası üçün istinad kimi qiymətləndirildi. Onların hamısı extension-a runtime dependency kimi yüklənmədi. Digər repoların saxlanma/offline/sonrakı iş qərarları 108 sətirlik cədvəldə ayrıca göstərilir. Bunlar ümumi kitabxana keyfiyyət reytinqi deyil, bu məqsədə uyğunluq qərarlarıdır.

## Əvvəl və indi

2.4 yenilikləri: real ExtraInfo başlıqları və redirect/target uyğunluğu; JavaScript global və lexical vəziyyətinin descriptor qrafı; window/document/qapalı shadow listener-lərinin mənbə və DOM əlaqəsi; yaradılan anda Blob və GLSL/WGSL məzmunu. Yeni araşdırma 18 əlavə sorğuda 370 namizəd, o cümlədən 291 ədəd 0 ulduzlu repo tapdı. [Mənbələr, seçim səbəbləri, worker başlanğıc xətası və yoxlamalar](RESEARCH-2.4.md).

2.3 yenilikləri: bitməyən fetch/XHR response-larının ilk bufer və canlı byte-ları; readonly OPFS faylları; canvas PNG və DOM-da istinad olunan blob/data resursları; bəyan edilmiş JS/CSS source map-ləri və onların embedded original kodunun `sources/` qovluğuna çıxarılması. Yeni araşdırma 18 GitHub sorğusu ilə 271 namizədi, o cümlədən 182 ədəd 0 ulduzlu reponu əhatə edir. [Mənbələr, seçimlər, limitlər və Chromium-da tapılan durable-buffer xətası](RESEARCH-2026-12-03.md).

2.2 yenilikləri: IndexedDB-nin schema-sı ilə yanaşı tipli record-ları; CacheStorage cavab byte-ları və səhifələmə; sessiyadan əvvəl yüklənmiş renderer resurslarının çıxarılması; dedicated/nested worker şəbəkəsi və kodu; müşahidə olunmuş frame URL-lərinə aid cookie-lər; brauzerin verdiyi runtime WASM bytecode-u; ZIP-də URL/versiya xəritəli `site/` və ayrıca `storage/` qovluqları. Offline CLI-yə CBOR, HLS/DASH, RSS/Atom, iCalendar və glTF/GLB parserləri əlavə edildi; bunlar extension-un MV3 bundle-ına yüklənmir.

Əvvəl bir `/api/items?page=2` sorğusu üçün əsasən metod, URL strukturu, status və header adları qalırdı. DevTools açıq olduqda yalnız seçilmiş statik MIME-lərin məzmunu saxlanırdı. Dərin rejimdə API cavabının məzmunu, POST gövdəsi, header dəyərləri, dəqiq URL, mənbə və body-nin saxlanma vəziyyəti ayrıca yazılır. Eyni URL müxtəlif cavab qaytaranda SHA-256 açarları versiyaları ayırır; eyni byte-lar yalnız bir asset kimi saxlanır.

Yeni dərin rejim aşağıdakıları toplayır:

- Sessiya başladıqdan sonra müşahidə olunan HTTP cavabları və brauzerin verdiyi sorğu gövdələri; API, sənəd, şəkil, JS/CSS, media və WASM üçün əvvəlki statik yol filtri tətbiq olunmur.
- WebSocket göndəriş/qəbul məzmunu və binar frame-lər, SSE-nin xüsusi event adları və ID-ləri. Hadisə sırası payload yazısının bitmə sırasından ayrıca saxlanır.
- İlkin, əl ilə tələb edilən və yekun DOM/layout snapshot-ları: mətn, input vəziyyəti, qapalı shadow ağaclarının flatten edilmiş görünüşü, paint order və seçilmiş computed style-lar.
- Browser accessibility ağacları; CSSOM və yaradılmış stylesheet məzmunları; brauzerdə parse olunmuş inline/dinamik script mənbələri; console və JS istisnaları.
- MHTML, tam səhifə PNG, localStorage/sessionStorage dəyərləri, IndexedDB schema/index və tipli record-ları, CacheStorage siyahısı və mövcud cavab məzmunları. IndexedDB readonly oxunuşu icazəli frame-də ayrıca izolə olunmuş world-də aparılır; Date/BigInt/Map/Set/binary/Blob və dövri istinadlar JSON-da tipli formada qorunur.
- Sessiya başlanmazdan əvvəl renderer-də qalmış HTML/resurs byte-ları; onların əvvəlki HTTP vaxt/header-ləri uydurulmur. Dedicated worker-lərin ayrıca target sessiyalarındakı trafik və kodu, müşahidə olunmuş icazəli frame URL-lərinə aid cookie-lər, əldə edilə bilən runtime WASM bytecode-u.
- Müşahidə edilən əlavə origin-lər, ölçü/queue hədləri, əlçatmaz frame-lər və əlaqə itkiləri.

## İstifadə

1. ZIP extension paketini çıxarın və `chrome://extensions` → Developer mode → Load unpacked vasitəsilə qovluğu seçin. Minimum Chrome versiyası 125-dir. [Chrome icazə qaydalarına](https://developer.chrome.com/docs/extensions/reference/api/permissions) görə `debugger` optional permission kimi qəbul olunmur; manifestdə tələb olunan icazədir. Faktiki [debugger bağlantısı](https://developer.chrome.com/docs/extensions/reference/api/debugger) yalnız “Dərin toplama” seçimi ilə sessiya başladanda açılır.
2. Sayt tabında popup-dan “Başlat” seçin. İlk yüklənmənin şəbəkə məzmununu almaq üçün sessiya başladıqdan sonra səhifəni yeniləyin.
3. Lazım olan səhifə, tab, menyu və siyahıları açın. “Yenilə” ilə müşahidə olunan əlavə CDN/API origin-lərini görün; lazım olanlara icazə verdikdən sonra onların ilkin sorğularını toplamaq üçün səhifəni yeniləyin. Manual origin sahəsi də saxlanılıb.
4. Mühüm vəziyyətlərdə “Snapshot”, sonda “Dayandır” və “ZIP” seçin. Dərin rejimdə DevTools-un açılması və ya Chrome-un sazlama bildirişindən bağlantının ləğvi capture-ı kəsə bilər; bu vəziyyət itki hesabatına düşür.

`Dərin toplama` xam səhifə/forma, API, sayt yaddaşı və cookie məlumatlarını ehtiva edir. Mövcud metadata rejimi ayrıca qalır. Köhnə sessiyaların formatı və DB adı dəyişməyib; dərinlik sahəsi olmayan sessiyalar metadata rejimi sayılır.

ZIP daxilində:

| Fayl                            | Məzmun                                                                 |
| ------------------------------- | ---------------------------------------------------------------------- |
| `inventory.json`                | Sessiya, typed hadisələr, mənbə/frame məlumatları və asset metadata-sı |
| `network.har`                   | HAR 1.2 sorğuları, mövcud body-lər və canlı mesaj genişlənmələri       |
| `archive.warc`                  | HTTP request/response cütləri və əlavə saxlanmış representation-lar    |
| `artifacts.jsonl`               | Hər məzmunun URL, məqsəd, hash və fayl əlaqəsi                         |
| `streams.jsonl`                 | WebSocket/SSE tarixçəsi və asset body istinadları                      |
| `coverage.json`                 | Əhatə, body vəziyyətləri, müşahidə olunan origin-lər, limit və itkilər |
| `assets/<sha256>`               | Orijinal saxlanmış byte-lar                                            |
| `pages/*.mhtml`, `images/*.png` | Rahat açmaq üçün səhifə və şəkil surətləri                             |
| `site/files/`                   | Sayt yolu və content hash-i ilə HTML, kod, API və resurs faylları      |
| `site/manifest.jsonl`            | Dəqiq URL, hash, versiya, provenance və çıxarılmış fayl əlaqəsi        |
| `storage/*.json`                 | Web storage, tipli IndexedDB record-ları, cookie və cache indeksləri  |
| `storage/opfs/files/<hash>`      | Sayt OPFS-sindəki faylların original binar məzmunu                     |
| `generated/`                     | Canvas PNG və DOM-da istinad edilən blob/data resursları              |
| `runtime/state/`                  | JavaScript global/lexical kökləri və descriptor obyekt qrafı          |
| `runtime/listeners/`              | Funksiya, script/sətir/sütun və DOM/backend node əlaqələri             |
| `runtime/shaders/`                | Müşahidə edilmiş literal GLSL/WGSL mənbələri                           |
| `sources/<map-hash>/`             | Map-də verilən original mənbələr və provenance manifesti              |
| `README.txt`                     | İxracın quruluşu və tipli storage formatının izahı                    |

Çıxarılmış faylları `npm run analyze -- inventory.json OUTPUT_DIR` və `npm run assets -- inventory.json ASSETS_DIR OUTPUT.json` ilə analiz etmək mümkündür. `ASSETS_DIR` arxivdəki `assets` qovluğudur. Xarici parserlər saytdan yeni məlumat yükləmək və ya onun kodunu icra etmək üçün işə salınmır.

## Dəqiq sərhədlər

Bu extension brauzerə çatmış və sessiya ərzində müşahidə olunmuş məlumatı, həmçinin brauzerdə qalan əlçatan resurs/yaddaş məzmununu əldə edir. Server kodunu, server DB-sini, açılmamış route-ları və dinamik vəziyyətləri, yüklənməmiş media seqmentlərini, DRM açarlarını və ixtiyari WebRTC trafiki tam çıxara bilməz. Form-file upload byte-ları CDP-də çatışmaya bilər. Shared/service worker internals və opaque-origin frame-lər tam əhatə edilmir. OPFS readonly və büdcəli şəkildə oxunur; locked fayllar və storage bucket-lər əlçatmaz qala bilər. Canvas şəkli WebGL command/shader replay-i deyil. 2.4 yeni Blob URL-lərinin byte-larını və literal GLSL/WGSL mənbələrini izləyir; əvvəlcədən revoke edilmiş və həddi aşan blob-lar, GPU command/texture/buffer state əlçatmaz qala bilər.

IndexedDB üçün `count`, `records`, `complete` və tipli `$type/$id/$ref` representation var. Hər database daxilində readonly transaction istifadə olunur; müxtəlif database/cache snapshot-ları birlikdə atomik deyil. Böyük/naməlum dəyərlər `Truncated` marker-i ilə göstərilir. Keş cavabları request header-ləri ilə uyğunlaşdırılır; silinmiş, əlçatmaz və ya həddi keçən body-nin ayrıca statusu qalır. `site/files` faylları dəyişdirilməyən representation-lardır; URL rewrite və tətbiqin tam offline replay-i əlavə olunmayıb.

HTTP body və DOM snapshot sənədləri sessiyanın icazəli origin-ləri ilə süzülür. CDP-nin paylaşılan string cədvəli də yenidən qurulur ki, çıxarılmış frame-in mətnləri orada qalmasın. MHTML/screenshot saxlanmış səhifə təsviridir; onların daxilində görünən resurs/frame-lər ola bilər. MHTML üçün əvvəlcədən görünən icazəsiz frame varsa tam arxiv əvəzinə əhatə boşluğu qeyd olunur. Naviqasiya və snapshot eyni anda baş verəndə arxiv konkret bir anın atomik tətbiq snapshot-u sayılmır.

Bəyan edilmiş, icazəli source map-lər əlavə bounded GET ilə alınır; təxmin edilən URL-lər, redirect-lər və external sourceRoot istinadları yüklənmir. OPFS/renderer/cache oxunuşları sayta əlavə HTTP sorğusu göndərmir.

HTTP body-lər brauzerin açdığı representation-dır, TLS və ya sıxılmış wire byte-ları deyil. Mətn CDP-dən Unicode kimi gələndə UTF-8 saxlanması ayrıca işarələnir; WARC charset, content encoding və uzunluğu saxlanmış gövdəyə uyğunlaşdırır. Orijinal müşahidə edilən başlıqlar inventarda qalır. CDP-nin adi request/response hadisələri bütün wire header-lərini və qoşmaları həmişə vermir; 2.4 ExtraInfo başlıqlarını ayrıca request ID ilə saxlayır və HAR/WARC ixracında birləşdirir. HAR wireStatus-u cached representation statusundan ayırır.

Standart hədlər: 100 000 hadisə, snapshot-da 14 000 collector node-u, 1 000 fərqli asset, body başına 8 MiB, stream mesajı başına 1 MiB, böyük səhifə arxivi/DOM üçün 64 MiB, PNG üçün 16 MiB və ümumilikdə 128 MiB fərqli məzmun. Bunlar `src/core/protocol.ts` daxilindədir. Eyni body-lər HAR/WARC tarixçəsində təkrar göründüyü və MHTML/PNG surətləri əlavə edildiyi üçün ixrac ölçüsü saxlanmış fərqli byte-ların cəmindən böyük ola bilər. File picker axınla yazır; file picker olmayan brauzerdə fallback ixrac RAM istifadə edir.

Yeni hədlər: frame storage snapshot-u üçün hesablanmış 4 MiB büdcə, hər dəyər üçün 1 MiB, ümumilikdə 5000 IndexedDB record-u və 6 saniyə; 32 database, 128 store, store başına 64 index. Schema, tip marker-ləri və binary base64 üçün yer də nəzərə alınır. Renderer tree başına 1000 resurs, origin başına 100 cache və 1000 entry səhifələnərək oxunur. Eyni fayl `assets/`, `site/files/` və digər rahat çıxışlarda təkrar yerləşə bilər; ZIP ölçüsü buna görə böyüyür.

Canlı DOM timeline-ı mətn/atributları məhdud uzunluqla saxlayır. Qapalı Shadow DOM, CSSOM və form vəziyyətinin tamlığı snapshot anlarına aiddir; bütün qısaömürlü vəziyyətlərin tam replay-i və bütün açılmamış virtual sətirlərin dataset-i vəd edilmir. Açıq Shadow DOM-un sonradan qoşulması bir saniyəlik aşkarlama dövrü ilə tutulur.

## Yoxlama

`npm run typecheck`, `npm test`, `npm run test:browser`, `npm audit`, `npm run zip`, `npm run verify:release`. Sonuncu əmr üçün `dist/` ZIP-i yeni `.output/` paketi ilə eyni olmalıdır. Paket dəyişdikdən sonra `npm run verify:release -- --update` yalnız paket və mənbə fingerprint-i sahələrini yeniləyir; testlər ayrıca işlədilir. [Yekun audit](AUDIT-2026-12-04.md): 36 unit testi, 5 Chromium sınağı və 0 asılılıq zəifliyi.

Yuxarıdakı 36 unit testi 2.4.1 buraxılışının tarixi nəticəsidir. Cari nəticələr və paket hash-i [verification.json](verification.json), tam auditin əhatəsi isə [yeni hesabatda](AUDIT-2.4.7.md) verilir. Unit/format/storage testləri offline parserlərin manifest, feed, calendar, CBOR və 3D metadata çıxışını da yoxlayır. Dərin Chromium sınağı ZIP-i extension-un öz ixrac səhifəsindən endirir, yenidən açır və içində API body-si olan HAR, MHTML, `site/files`, manifest və əhatə hesabatını yoxlayır. WARC digest-i üçün istifadə olunan `hash-wasm` kitabxanasına görə extension səhifələrinin CSP-sində `wasm-unsafe-eval` icazəsi var. Runtime arxiv asılılıqlarının bildirişləri paketdəki `THIRD-PARTY-NOTICES.txt` faylına əlavə edilib.

Yoxlamalar query variantlarını və məzmun versiyalarını, POST və binar byte-ları, gzip-dən açılmış representation-u, redirect addımlarını, frame ID toqquşmalarını, adlandırılmış SSE-ni, WebSocket-in iki istiqamətini, ölçü/kvota boşluqlarını, dayandırma zamanı yazıları, WARC/HAR oxunuşunu və icazəsiz frame string-lərinin süzülməsini əhatə edir. Chromium fixture-i ayrıca qapalı shadow məzmununu, yaradılmış açıq shadow-un bütün uşaqlarını, mətn dəyişikliklərini, əlçatan təsviri və storage asset-ini yoxlayır.

2.2 sınağı 105 real CacheStorage cavabını iki səhifədən, IndexedDB-nin count/index/record-larını, Date/BigInt/Map/Set/binary/Blob və dövri istinadları, HttpOnly cookie-ni, runtime WASM byte-larını və dedicated worker API cavabını təsdiqləyir. Sessiyadan əvvəl yüklənmiş şəkil bərpa olunur; həmin mərhələdə əlavə image request və cache URL-lərinə HTTP request göndərilmədiyi server sayğacı ilə yoxlanır. Kiçildilmiş record/value/time büdcələri üzrə qismənlik marker-ləri və DB məzmununun dəyişmədiyi ayrıca test edilir.

2.4 sınağı runtime qrafı, lexical köklər, dövr/alias, listener-lər, Blob/shader və real başlıqları ZIP-dən yoxlayır; worker runtime və revoked Blob da əvvəlki dərin sınağa əlavə olunub. Yeni hədlər və sərhədlər [2.4 hesabatındadır](RESEARCH-2.4.md).

2.3 sınağı bitməyən fetch-in ilk və son UTF-8 hissələrini, OPFS binar faylını, empty directory və oversized statusunu, canvas/data/blob məzmunlarını, source map və original TypeScript-in ZIP-dən oxunuşunu yoxlayır. Unit sınaqları yarışan stream hadisələri, yaddaş limiti, OPFS timeout/locked fayl və source path traversal hallarını da yoxlayır.

Auditin təkrarı:

```powershell
python scripts/audit_research.py C:\Users\Acer\Desktop\catcher-research-repos docs
```

Əvvəlki ExcelJS/`uuid` xəbərdarlığı `uuid@11.1.1` override-ı ilə düzəldilib; 5 dekabr 2026 yoxlamasında `npm audit` sıfır zəiflik bildirdi. ExcelJS browser paketinə daxil edilmir; `devtools-protocol` yalnız compile zamanı tiplər üçündür.
