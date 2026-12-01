# AVIS Raw Capture — dərin texniki audit

> Bu sənəd 1.x versiyasına aiddir. 2.0 üçün [cari təlimata](README.md) baxın.

> Tarixi auditdir; sonrakı düzəlişlər və hələ qüvvədə olan risklər üçün [DEEP-REVIEW.md](DEEP-REVIEW.md) və [README.md](README.md) sənədlərinə bax.

**Yoxlanmış branch bazası:** `main`, 2026-12-01 tarixli `21c8f6b25b431fab7f286600d03c0f88d41b3eb3` commit-i  
**Bu auditdə hazırlanmış dəyişiklik:** Raw Capture 1.2.0, `fix/raw-capture-observability-v2` branch-i

## 1. Əsas nəticə

`raw-capture` AVIS/KARG saytının server tərəfini köçürən və ya bütün API-ləri avtomatik kəşf edən alət deyil. Bu, istifadəçinin real Chrome sessiyasında açdığı səhifələri müşahidə edən, brauzerin gördüyü client-side izləri lokal saxlayan **passiv inventar alətidir**.

O, extension agentinin sonradan istifadə edə biləcəyi dörd növ bilik yaradır:

1. **UI xəritəsi:** səhifə/DOM ağacı, açıq menyular, idarəetmə elementləri, etiketlər, atributlar və istifadəçi qarşılıqlı əlaqəsi.
2. **Şəbəkə xəritəsi:** brauzerin həqiqətən göndərdiyi request-lər, HTTP metodları, endpoint şablonları, header adları, body field/type sxemləri, status və JSON response sxemləri.
3. **Client resurs xəritəsi:** yüklənmiş JS/CSS/source map/JSON/SVG/WASM/font faylları və onların metadata-sı.
4. **İcra konteksti:** SPA route dəyişiklikləri, frame-lər, storage açarlarının adları, IndexedDB ad/version məlumatı və service worker qeydiyyatları.

Bu məlumatlar sonrakı agent üçün güclü başlanğıc bazasıdır, amma "saytdakı hər şey" demək deyil. Brauzerin heç vaxt görmədiyi endpoint, açılmamış modal, başqa istifadəçi rolunda görünən menyu və backend kodu bu yolla əldə edilə bilməz.

## 2. Faylların arxitekturada rolu

| Fayl | Vəzifə |
|---|---|
| `manifest.json` | Manifest V3 icazələri, popup və service worker qeydiyyatı. Geniş HTTPS host icazəsi yalnız optional-dır; istifadəçi başlanğıcda konkret origin verir. |
| `popup.html` / `popup.css` | Capture idarəetmə panelinin görünüşü və status/ixrac düymələri. |
| `popup.js` | Origin icazəsini soruşur, capture session başladır/dayandırır, content script-ləri qeydiyyata alır, IndexedDB-dən JSON/ZIP ixrac edir və session-u silir. |
| `capture-main.js` | Səhifənin MAIN world qatında Fetch/XHR, DOM, route, resurs və UI hadisələrini müşahidə edir. |
| `bridge.js` | MAIN world-dən gələn metadata-nı isolated extension world-ə ötürür; səhifə ilə extension runtime arasında körpüdür. |
| `worker.js` | Session və rekordları IndexedDB-də saxlayır, Chrome `webRequest` lifecycle hadisələrini tutur, icazəli origin-dən statik asset-ləri endirir. |
| `README.md` | Quraşdırma, capture prosesi, məxfilik və əsas limitlər. |

Bu qovluğun manifest-i repo kökündəki AVIS/KARG automation extension manifest-indən ayrıdır. Raw Capture üçün Chrome-da **məhz `raw-capture/` qovluğu** ayrıca “Load unpacked” edilməlidir; repo kökü başqa extension-dur.

## 3. Məlumat axını

```text
AVIS/KARG page
   ├─ MAIN world: capture-main.js
   │    ├─ DOM / interaction / route / resource timing
   │    ├─ page Fetch + XHR metadata and JSON schemas
   │    └─ window.postMessage (metadata only)
   │
   ├─ ISOLATED world: bridge.js
   │    └─ chrome.runtime.sendMessage
   │
   └─ Chrome browser network stack
        └─ worker.js: chrome.webRequest lifecycle
                  │
                  ▼
             IndexedDB
             ├─ sessions
             ├─ records
             └─ assets (binary ArrayBuffer)
                  │
                  ▼
             popup.js → JSON / ZIP export
```

MAIN world kodu səhifənin JS mühitində işləyir, bridge isə extension-un isolated mühitindədir. API payload dəyərləri bridge-ə ötürülmür; page hook-ları yalnız metadata və JSON sxemi yaradır. Chrome `webRequest` axını birbaşa service worker-ə gəlir.

## 4. Əhatə matrisi
- Snapshot sayı limiti `capture-main.js` kontekstinə aiddir: hər frame-in ayrıca JS realm-ında maksimum 180 snapshot; sessiya üzrə ümumi rekord limiti isə worker-də 50,000-dir.


| Sahə | Hazırkı əhatə | Qeyd |
|---|---|---|
| Səhifə/DOM | Elementlər, parent əlaqəsi, tag, təhlükəsiz atributlar, görünmə statusu, seçilmiş UI etiketləri | Limit 14,000 node/snapshot. |
| Açıq Shadow DOM | 1.2.0 branch-də traversal əlavə edilib | Closed Shadow DOM brauzer tərəfindən açılmır. |
| iframe | 1.2.0 branch-də eyni-origin/uyğun frame-lərə all-frames injection və parent snapshot-da frame metadata-sı əlavə edilib | İcazəsiz cross-origin frame daxilinə baxılmır. |
| Click və form | Click, change, submit | Field dəyərləri saxlanmır. |
| Klaviatura/focus/input | 1.2.0 branch-də focus-in/out, input metadata, Enter/Escape/Tab/arrow və digər təhlükəsiz naviqasiya düymələri | Yazılan simvollar və input dəyərləri saxlanmır. |
| Hover/pointer | 1.2.0 branch-də interaktiv elementə pointer-enter | Hər pointer hərəkəti deyil, elementə daxilolma müşahidə edilir. |
| Scroll | 1.2.0 branch-də debounced scroll snapshot | Virtualized/lazy content üçün faydalıdır. |
| Fetch | Method, endpoint şablonu, query adları/tipləri, header adları, request body sxemi, response status/MIME/header adları və JSON sxemi | Request/response body dəyərləri saxlanmır. |
| XHR | Method, endpoint, header adları, body sxemi, status və JSON response sxemi | Blob/ArrayBuffer response-larının real məzmunu oxunmur. |
| Chrome webRequest | Before-request, before-send-headers, headers-received, completed və error | `requestId` lifecycle fazalarını birləşdirmək üçündür; 1.2.0-da tab/frame/document konteksti də əlavə olunur. |
| WebSocket/EventSource | URL və bağlantı metadata-sı | Mesajlar/payload-lar saxlanmır. |
| Resource Timing | Yüklənmiş resursların URL şablonu, initiator tipi, müddət və ölçülər | Cross-origin ölçülər TAO/CORS qaydalarına görə sıfır və ya natamam ola bilər. |
| SPA route | pushState, replaceState, hashchange, popstate | Server-side routing-in bütün mümkün route-ları avtomatik siyahılanmır. |
| Storage/runtime | localStorage/sessionStorage açar adları, IndexedDB DB adı/version, SW scope/script URL, viewport/browser məlumatı | Storage dəyərləri saxlanmır. |
| Client faylları | İcazəli eyni-origin JS/MJS/CJS/CSS/map/JSON/SVG/WASM/font | Asset-lər ZIP-ə raw byte kimi yazılır; CDN raw faylları avtomatik daxil deyil. |

## 5. 1.2.0 branch-də əlavə edilmiş düzəlişlər

- **Snapshot fingerprint düzəlişi:** əvvəlki fingerprint obyektinə hər dəfə dəyişən `page.time` daxil idi; eyni DOM vəziyyəti buna görə təkrar snapshot yarada bilərdi. Hash indi vaxt və səbəb sahəsini nəzərə almır, real struktur dəyişikliklərini əsas götürür.
- **Açıq Shadow DOM:** açıq shadow root-ların elementləri DOM traversal-a daxil edilir; shadow root-un birbaşa uşağının parent əlaqəsi host elementinə bağlanır.
- **iframe müşahidəsi:** uyğun frame-lərə content script `allFrames` ilə tətbiq edilir; əsas sənədin snapshot-ında iframe src/title/name/sandbox və same-origin statusu saxlanır.
- **UI hadisələrinin genişləndirilməsi:** input (dəyərsiz), focus-in/out, təhlükəsiz klaviatura naviqasiyası, pointer-enter və scroll müşahidəsi.
- **Query parametr tipləri:** parametr dəyəri yazılmadan `empty/boolean/number/uuid/date-time/opaque/string` kimi tip təsnifatı əlavə edilib.
- **Network konteksti:** browser-level qeydlərə tabId və request-i başladan document URL şablonu əlavə edilib; content-script qeydlərinə də tabId yazılır.
- **Stop lifecycle (qismən):** MAIN world hook-larında STOP/START mesajlarını qəbul edən mexanizm var. Lakin popup Stop zamanı tabs.sendMessage ilə yalnız default/main frame-ə müraciət edir; allFrames child-frame hook-larının hamısına ayrıca stop təsdiqi göndərilmir. Worker session-u inactive etdiyinə görə sonrakı rekordlar saxlanmır, amma child-frame hook-ları işləməyə davam edə bilər. Popup mövcud session id olduqda Start düyməsini deaktiv etdiyindən real Resume UI əməliyyatı hazırda yoxdur. Bu səbəbdən eyni səhifədə Resume dəstəyi tamamlanmış funksiya kimi qəbul edilməməlidir.
- **Row key məxfiliyi:** `data-row-key` daxilindəki orta ID hissələri uzunluqdan asılı olmayaraq maskalanır; ilk (task type kimi) və son status hissəsi saxlanır.

## 6. API və şəbəkə qeydlərinin düzgün şərhi

Bir endpoint-in capture-da görünməsi onun bütün mümkün request variantlarının görüldüyü demək deyil. Məsələn, eyni URL üçün GET və POST, fərqli filter parametrləri, müxtəlif task statusları və fərqli istifadəçi rolları ayrı müşahidələr tələb edə bilər.

JSON sxemi yalnız struktur göstəricisidir. Cari schema collector:
- obyekt üçün maksimum 200 açarı yazır;
- array üçün ilk 4 elementdən unikal sxemləri çıxarır;
- dərinliyi 8 səviyyə ilə məhdudlaşdırır;
- JSON response üçün 2 MB-dan böyük `Content-Length` olduqda schema parsing-i ötürür.

Buna görə qeyri-adi array elementləri, gecikmiş/opsional sahələr və çox dərin obyektlər görünməyə bilər. Fetch-in `Request` obyektindən verilən body bəzi hallarda `init.body` kimi görünmədiyi üçün body sxemi itə bilər; bu ayrıca müşahidə boşluğu kimi nəzərə alınmalıdır. Browser-level `webRequest` lifecycle qeydləri endpoint-i sübut edə bilər, amma API response body-sini oxumur.

`requestId` eyni browser request-in müxtəlif lifecycle fazalarını birləşdirmək üçündür. Fetch/XHR page-hook qeydləri ilə webRequest qeydlərinin arasında qəti, birbaşa ID əlaqəsi yoxdur; onları endpoint, method, zaman, tab və frame kontekstinə görə ehtiyatla tutuşdurmaq lazımdır.

## 7. Statik asset-lər və source map-lər

Eyni-origin resursların raw faylları asset URL-nin pathname uzantısı və MIME yoxlamasından sonra ZIP-ə yazılır. Mövcud limitlər:
- maksimum 500 asset;
- hər fayl maksimum 8 MB;
- ümumi asset ölçüsü maksimum 100 MB;
- JS/CSS daxilində tapılan sourceMappingURL-lərdən bir fayl üçün maksimum 8 source map linki izlənir.

Bunlar backend kodu deyil, brauzerə verilən client-side artefaktlardır. Bundle-lar minified ola, source map-lər isə orijinal modul adları və daxili arxitektura göstərə bilər. JSON fayllar da bəzən konfiqurasiya və ya istifadəçiyə aid məlumat saxlaya bilər; ZIP-i paylaşmazdan əvvəl yoxlamaq vacibdir.

## 8. Nəyi əldə etmək mümkün deyil və niyə

- Backend-in source code-u, verilənlər bazası, server-side controller/route siyahısı və daxili servis çağırışları.
- İstifadəçinin heç vaxt açmadığı səhifə, menyu, modal, tab, dropdown və ya permission-gated UI.
- Heç vaxt baş verməmiş API çağırışı və həmin çağırışın response sxemi.
- Closed Shadow DOM, icazəsiz cross-origin iframe DOM-u və icazə verilməmiş CDN resurslarının raw məzmunu.
- WebSocket/EventSource mesaj məzmunu, API response body məzmunu, sənədlər/qoşmaların binary-si.
- Inline script source text və canvas/WebGL-də yalnız piksel kimi çəkilmiş məzmun.
- Başqa işçi/rol/şöbə hesabında görünən UI və API hüquqları; bunu yalnız həmin rola qanuni giriş olan ayrıca sessiyada yoxlamaq mümkündür.

Bu sərhədlər alətin səhvi deyil: browser capture yalnız brauzerin icazə ilə müşahidə etdiyi məlumatı görə bilər.

## 9. AVIS/KARG üçün tövsiyə olunan capture marşrutu

Capture sessiyasında eyni origin-də aşağıdakı ardıcıllıqla gəz:

1. **Başlanğıc və naviqasiya:** girişdən sonra görünən ana səhifə; hər sol menyu; hər submenu; breadcrumb və tab-lar.
2. **Hər əsas səhifə:** ilk görünüş, yuxarı/orta/aşağı hissələr, sticky header/sidebar, scroll ilə açılan hissələr.
3. **Cədvəllər:** hər filter paneli, axtarış, sıralama, page size və pagination; ən azı bir neçə səhifə; boş nəticə və nəticəli vəziyyət.
4. **Formlar:** yalnız təhlükəsiz/sınaq məlumatı ilə field-lərə focus, input, select, checkbox/radio, validation və submit-dən əvvəlki görünüş. Real məlumat dəyərləri ixraca yazılmır, amma canlı sistemdə state dəyişdirən submit etmə.
5. **Menyular və modallar:** hər dropdown, context menu, accordion, tooltip, modal və tab; klaviatura ilə Enter/Escape/Arrow/Tab davranışı.
6. **Sənəd/qoşma baxışı:** yalnız təşkilat qaydasına uyğun, read-only baxış; sənədin binary məzmununu toplamaq bu alətin məqsədi deyil.
7. **Fərqli task/status növləri:** siyahıda görünən hər task type və status üçün ən azı bir nümunə; permission fərqləri varsa yalnız qanuni səlahiyyətli hesabla ayrıca sessiya.
8. **İxrac:** capture-ı dayandır, JSON və ZIP-i endir, JSON-da qeydlərin sayını və ZIP-də asset-ləri yoxla. İxracı yoxlamadan session-u silmə.

Düymələri inventory naminə kor-koranə basma. Təsdiq, imzalama, göndərmə, qeydiyyat, silmə, yönləndirmə və status dəyişdirən əməliyyatları yalnız ayrıca test mühitində, səlahiyyət və təsdiqlə yoxlamaq lazımdır.

## 10. Sonradan agent yazmaq üçün export-dan istifadə qaydası

Agent üçün inventarı belə normallaşdırmaq məqsədəuyğundur:

- **Pages:** `origin + path + queryKeys` əsasında səhifə/route qrupları; hər snapshot üçün `reason`, frameId və DOM node-ları.
- **Controls:** `tag + role + data-testid + id/name + aria-*` əsasında element identifikasiyası; label və parent chain köməkçi siqnal olsun. Təkcə görünən text-ə bağlanma.
- **Actions:** click/focus/input/keyboard/pointer/scroll qeydlərini sonrakı snapshot və route dəyişiklikləri ilə zaman ardıcıllığında bağla.
- **Endpoints:** `origin + path + method` əsas açar; queryParamTypes, request body schema, response status/schema və browser requestId fazalarını əlavə et.
- **Assets:** ZIP-dəki faylları URL ilə uyğunlaşdır; bundle daxilində API path, route, task enum, UI label və feature flag axtar.
- **Confidence:** hər faktı `observed`, `inferred` və ya `unknown` kimi işarələ. Bir dəfə görünən endpoint-i universal qayda kimi qəbul etmə.

Agent yalnız capture-dan çıxan müşahidə olunmuş selector və API davranışına əsaslanmalı; unknown sahələr üçün fərziyyə ilə POST/PUT/DELETE yaratmamalıdır.

## 11. İş cihazında yoxlama checklist-i

- [ ] Extension yalnız `raw-capture/` qovluğundan yüklənib.
- [ ] Start zamanı yalnız portalın HTTPS origin icazəsi verilib.
- [ ] İlkin snapshot yazılıb; eyni səhifə dəyişmədən saxlananda timestamp fərqinə görə duplicate snapshot yaranmır.
- [ ] Sol menyu, dropdown, modal, tab və accordion açıldıqda yeni DOM snapshot görünür.
- [ ] Scroll və lazy-load sonrası yeni snapshot/route/resource qeydi yaranır.
- [ ] Açıq Shadow DOM olan komponent varsa onun uşaqları görünür.
- [ ] Eyni-origin iframe varsa frame metadata-sı və frameId-li qeydlər görünür.
- [ ] Input testində heç bir real dəyər export-a düşmür; yalnız field metadata və hadisə tipi görünür.
- [ ] GET və təhlükəsiz read-only sorğular üçün Fetch/XHR və webRequest qeydləri yaranır.
- [ ] Query parametr adları və tipləri görünür, query dəyərləri görünmür.
- [ ] Eyni requestId üzrə browser lifecycle fazaları tutuşdurula bilir.
- [ ] ZIP-də endirilmiş eyni-origin client bundle-lar mövcuddur; asset limitləri səbəbindən skip varsa metadata-da qeyd edilir.
- [ ] Stop-dan sonra yeni rekord əlavə edilmir; JSON/ZIP ixrac açılır.
- [ ] Export yoxlanandan sonra session silinib yeni sessiya başlada bilir.

## 12. Yekun qiymətləndirmə

Raw Capture 1.2.0 bu repo üçün daha faydalı **client-side reverse-engineering inventory** yaradır. Ən vacib qalan iş texniki koddan çox capture keyfiyyətidir: bütün route-ları, menyuları, filtrləri, state-ləri və səlahiyyət fərqlərini həqiqi portal sessiyasında sistemli gəzmək və export-u yoxlamaq. Bu audit statik kod baxışıdır; AVIS/KARG canlı mühitində Chrome ilə runtime sınağı aparılmayıb.


## 13. 2026-12-01 follow-up: implementation-level gaps

Bu bölmə əvvəlki auditdəki əhatə təsvirini real kodun popup/bridge/worker axını ilə tutuşdurduqdan sonra əlavə edilib. Bunlar canlı AVIS/KARG runtime sınağı deyil, main branch kodundan çıxarılan nəticələrdir.

1. **Cross-origin webRequest host icazələri:** Manifest webRequest permission və https://*/* optional host pattern-i elan edir, amma popup Start zamanı yalnız cari portal origin-i üçün icazə istəyir. Chrome subresource webRequest hadisəsi üçün həm sorğunun requested URL-inə, həm də initiator origin-ə host access tələb edir. Başqa hostdakı API/CDN çağırışlarının browser-level lifecycle qeydləri buna görə natamam qala bilər. Page-world Fetch/XHR wrapper-i öz səhifəsinin Fetch/XHR çağırışlarını görə bilər, lakin bu bütün browser trafikinin əvəzi deyil. Rəsmi qayda: https://developer.chrome.com/docs/extensions/reference/api/webRequest

2. **Stop/Resume və frame hədəflənməsi:** popup-un tabs.sendMessage çağırışları frame id verilmədikdə main frame-ə yönəlir. Kod isə content script-ləri allFrames: true ilə qeyd edir. Worker active=false olduqdan sonra child frame-lərdən gələn qeydlər saxlanmır, lakin page hook-ları işlək qala bilər. Popup mövcud session id olduqda Start düyməsini bağlayır; capture-main.js daxilindəki START mesajı popup-dan real Resume kimi istifadə edilə bilmir. Session metadata-sında başlanğıc tabId də saxlanmır; Stop və manual snapshot popup açılan anda aktiv tab-a göndərilir. Tab dəyişdirilməsi və çoxframe ssenarilərində bu davranış ayrıca yoxlanmalıdır.

3. **Fetch/XHR əhatəsi:** Fetch hook əsasən init.body-ni təsvir edir; body Request obyektinin daxilindədirsə schema itə bilər. navigator.sendBeacon, ServiceWorker/SharedWorker kontekstlərindəki fetch və digər window xarici transport-lar birbaşa page hook ilə instrumentasiya edilmir. webRequest yalnız lazımi host icazələri olduqda metadata verə bilər.

4. **UI əhatəsi:** DOM snapshot tam HTML/text serialization və layout ölçüləri deyil. label() bütün cədvəl başlıqlarının və cell mətninin saxlanmasına zəmanət vermir. Click listener yalnız məlum interaktiv selector-ə uyğun gələn target/ancestor tapdıqda event yazır; role/tabindex/ARIA olmayan custom clickable div elementləri qaça bilər.

5. **Bridge input trust:** bridge.js proqnozlaşdırıla bilən window.postMessage channel string-i qəbul edir. Portal səhifəsinin öz JS-i də eyni channel ilə saxta record göndərə bilər. Bridge gələn record-un kind/schema/ölçüsünü tam doğrulamır. Gələcək kod dəyişikliyində message validation və ölçü limiti tətbiq edilməlidir.

6. **Asset memory limit:** worker.js Content-Length yoxdursa response-u əvvəlcə bütöv arrayBuffer() edir və 8 MB limiti sonra yoxlayır. Beləliklə limit həmin cavabın əvvəlcədən yaddaşa yüklənməsinin qarşısını tam almır. Raw JSON/source map faylları həssas konfiqurasiya və ya istifadəçi məlumatı daşıya bilər; extension onları eyni-origin credentials ilə GET edir.

7. **Məxfilik redaksiyası:** path redaction UUID-like, 7+ rəqəmli və uzun opaque string nümunələrinə əsaslanır. Qısa və qeyri-standart ID-lər qala bilər. Label və bəzi HTML atributları da şəxsi/vergi ödəyici məlumatı saxlaya bilər. JSON/ZIP ixracı paylaşılmadan öncə yoxlanmalıdır.

Tam data modeli, export parsing qaydası, API correlation, iş cihazında capture playbook-u və agent üçün normallaşdırılmış output tələbləri AGENT-HANDOFF.md sənədinə köçürülüb.
## 14. 2026-12-01 hardening branch: Raw Capture 1.3.0

This section records code changes on branch \`fix/raw-capture-hardening-2026-12-01\`. It is a static code review; it does not imply successful live portal testing.

- **Tab isolation:** the session stores its originating tab ID. Page-world records, asset fetch requests and \`webRequest\` events are rejected when they do not belong to that tab.
- **Exact external-origin permissions:** the popup lets the operator request one exact port-free HTTPS origin. The origin is persisted for later capture sessions. No wildcard host request is made. Browser-level API/CDN lifecycle events are retained only for approved origins and the original tab.
- **External asset credential boundary:** static resources from approved external origins are fetched with \`credentials: "omit"\`; only the portal origin uses \`credentials: "include"\`.
- **Bounded asset streaming:** worker reads response streams and aborts at the 8 MB per-file or remaining 100 MB session limit. It does not fall back to an unbounded \`arrayBuffer()\` when a readable stream is absent. A serial queue prevents concurrent asset downloads from overshooting the total budget. Asset keys are SHA-256 URL hashes; exported path components are redacted and receive short hash suffixes to avoid filename collisions.
- **Bounded API schema inspection:** Fetch can inspect JSON and URL-encoded body schemas from a \`Request\` object as well as \`init.body\`. Request/response inspection is bounded to 2 MB of stream data. XHR string responses and recursive schema traversal are also bounded. Values are not stored.
- **Additional observation:** hash-router path/query-key metadata, \`sendBeacon\` descriptors, and additional custom click candidates (\`data-testid\`, \`data-action\`, \`onclick\`) are recorded.
- **Bridge hardening:** record shape and serialized size are checked; event/asset rates and startup queue are capped. The predictable \`postMessage\` channel is not authenticated. Page JavaScript may still forge a structurally valid record, so bridge events remain untrusted observations; browser \`webRequest\` events are separately sourced by the extension worker.
- **Frame targeting:** Start/Stop/snapshot commands are broadcast to all injectable frames in the original tab. This is best-effort and is not proof that every frame accepted the message. Cross-origin frame DOM remains outside the portal-origin-only registered content-script scope unless separately configured and tested.

### Static validation

The updated JavaScript files and Manifest JSON were syntax-checked after the initial hardening pass. This is not a substitute for Chrome runtime tests. Re-run the checks after any later edits and complete the work-device checklist in \`AGENT-HANDOFF.md\`.

### Remaining coverage gaps

Raw Capture still does not collect backend source code, uncalled endpoints, full API response values, WebSocket/EventSource message payloads, ServiceWorker/SharedWorker internal fetches, closed Shadow DOM, complete arbitrary DOM text/layout, or routes hidden by roles not present in the tested account. External origins must be explicitly allowed. JSON/source maps and visible labels may still expose sensitive internal or personal information; review exports locally before passing them to an agent.


## 15. 2026-12-01 follow-up: Raw Capture 1.4.0 and taskType row labels

The `feat/raw-capture-tasktype-inventory-v1.4` branch adds a separate, read-only visual taskType label to the main AVIS/KARG assistant and improves the passive inventory:

- **Task list labels:** the root extension now injects `tasktype-badges.js` when its popup is opened on `/member/tasks`. It reads `data-row-key` or exposed React row-key props, then inserts the lower-case taskType as a small green label at the start of the first table cell. A MutationObserver reapplies labels after client-side table updates. It does not call the API or change task state.
- **Table metadata:** Raw Capture snapshots now contain a `tables[]` summary for HTML tables and ARIA grids/tables, including column-header labels, safe attributes, visibility, visible row count and a virtualization hint. Data-cell contents are not copied.
- **Route query types:** route snapshots include inferred value types for query parameters in both normal and hash routes; parameter values remain omitted.
- **Browser request JSON schemas:** the worker attempts to parse small (≤ 2 MB) raw JSON request bodies from `webRequest` metadata transiently and stores only a bounded key/type schema. Form field names and byte counts remain metadata only.
- **Normalizer task-row fix:** `analyze-export.cjs` extracts taskType/status from every DOM node carrying `data-row-key`, before the interactive-control filter. It adds `task-rows.json` with grouped route/type/status evidence and a selector candidate. Observation counts can include the same virtualized row in multiple snapshots and must not be interpreted as unique task counts.

Static JavaScript syntax parsing passed for the modified JavaScript files in this branch. This does not establish Chrome runtime behavior. Required work-device checks include dynamic row insertion/re-rendering, table headers with nested/ARIA structures, URL-encoded request bodies, raw JSON bodies at and over the 2 MB cap, and correct capture/export of the new metadata.

## 16. Follow-up review — Raw Capture 1.5.0

Review base: feat/raw-capture-tasktype-label-v1.5 branched from the latest main commit on 2026-12-01. This is a static review only; no AVIS/KARG runtime session was available.

### Changes made

1. TaskType visual label placement. The root AVIS extension already had tasktype-badges.js from PR #8. Its previous host selection always chose the first td/gridcell, which could be a narrow checkbox column. The updated selector skips known selection cells and checkbox-only cells, then chooses the first non-selection cell with visible text (falling back to the first remaining data cell). Label text remains lowercase, green, small, aria-hidden, and read-only.
2. Extensionless client bundles. The Raw Capture page collector now also proposes extensionless resources when Resource Timing marks them as script/style resources or they are referenced by script/stylesheet/modulepreload/script-preload tags. This covers bundlers that serve /assets/chunk-name without .js or .css.
3. Defense in depth. The bridge and worker accept extensionless asset paths only as candidates; the worker continues enforcing HTTPS, exact approved origins, API/file/download/attachment path exclusions, byte limits, and the JavaScript/CSS/JSON/SVG/WASM/font MIME allowlist. Non-static MIME responses are rejected.
4. Resource Timing capacity. The page requests a 2,000-entry Resource Timing buffer before taking the first snapshot to reduce loss of later lazy-loaded bundles.

### Remaining limits and risks

- The asset candidate message carries URLs rather than a cryptographically authenticated initiator type. The MAIN-world page can theoretically send a forged message; the worker HTTPS/origin/path/MIME checks are the enforcement boundary. Captured bytes still come only from explicitly approved origins and supported MIME types.
- Extensionless asset retrieval is not verified against the live portal. Some servers may return unsupported MIME types or require query parameters; query strings are deliberately stripped by the existing bridge and worker, so signed/query-dependent assets may not download.
- Resource Timing still has browser-specific visibility, timing-buffer, and TAO limitations. A 2,000-entry buffer is an improvement, not completeness.
- The taskType label still depends on data-row-key or React props/fiber fields. React internals can change between portal builds; data-row-key remains the preferred stable source.
- The normalizer task row inventory remains an observation log, not a unique task database. Virtualized rows can recur across snapshots.
- Raw source maps/JSON and visible labels can reveal internal technical details or personal information. Export review and approved private storage remain mandatory.

### Work-device validation checklist

- Confirm the label is visible on AVIS and KARG task rows with and without a leading selection checkbox.
- Confirm one label per row after sort, filter, pagination, lazy loading, and React row replacement.
- Confirm ExamineDoc, IntDocExamine, OutDocExamine, AdminDocReview, and unknown taskType strings render as lowercase text without affecting row clicks.
- Confirm .js, .mjs, .css, source maps, and extensionless script/style URLs are captured only for approved origins.
- Confirm HTML, binary document attachments, file-storage responses, API paths, and unsupported MIME types are not stored as static assets.
- Confirm large assets are rejected at the existing 8 MB/file and 100 MB/session limits.
- Inspect JSON export and ZIP locally for personal labels and sensitive data before sharing with an agent.
