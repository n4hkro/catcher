# AVIS Raw Capture

Chrome Manifest V3 extension. Portalda analiz və avtomatlaşdırma aparmır; AVIS/KARG-də istifadəçinin real brauzer gedişi zamanı görünən UI, route, network metadata və yüklənmiş statik client resurslarını lokal saxlayıb JSON/ZIP ixrac edir.

Texniki təhvil və export sxemi: [AGENT-HANDOFF.md](AGENT-HANDOFF.md). Kod baxışının detalları və məhdudiyyətlər: [AUDIT.md](AUDIT.md). İş cihazı üçün addım-addım plan: [WORK-CHECKLIST.md](WORK-CHECKLIST.md).

## Quraşdırma

**Versiya:** 1.8.0 (lokal testlər və sintetik Chromium sınaqları var; həqiqi MV3 extension mühiti və canlı portal sınağı hələ tələb olunur).

1. Reponu endir.
2. Chrome-da `chrome://extensions` → Developer mode → Load unpacked.
3. `raw-capture` qovluğunu seç.
4. AVIS/KARG HTTPS portalını aç.
5. Real body və dəyərlər də lazımdırsa popup-da **Həssas tam payload rejimi** seç və xəbərdarlığı təsdiqlə. Sonra **Capture başlat** bas və yalnız açıq portal origin-i üçün icazə ver. Başladıqdan sonra səhifəni yenilə; beləliklə ilkin yüklənmə request-lərini və bundle-ları müşahidə etmək şansı artır. Yeniləmə bəzi giriş axınlarına və açıq formalara təsir edə bilər.
6. Capture zamanı portalın bölmələrinə özün keç. Sol menyuları, tabları, dropdown-ları, accordion-ları və modalları aç.
7. Cədvəllərdə səhifələmə, filtrlər və axtarışlarla maraqlandığın görünüşləri yarat; uzun səhifələrdə aşağıya scroll et ki, lazy-loaded kontent yüklənsin.
8. Hər mühüm görünüşdə **Bu səhifənin snapshot-ını çək** istifadə et. Son sorğuların bitməsini gözlə, **Dayandır** bas və əməliyyat tamamlanana qədər popup-ı açıq saxla. Növbə timeout verirsə sessiya aktiv qalır; gözlə və yenidən Dayandır. Popup bağlanar və ya Chrome dayanar/çöksə tamamlanma zəmanəti yoxdur.
9. Dayandırdıqdan sonra **Capture-ı yoxla** bas, problemli hissələri və popup xəbərdarlıqlarını yoxla. JSON və ZIP ixrac et, hər iki faylın açıldığını təsdiqlə; yalnız sonra sessiyanı **Sil**. Bir neçə qısa, adlandırılmış sessiya böyük sessiyadan daha etibarlıdır.

## Toplanan məlumat — standart metadata rejimi

- DOM node ağacı, parent-child əlaqələri, görünmə statusu, təhlükəsiz atributlar, test ID-lər və interaktiv UI etiketləri; HTML table/ARIA grid başlıqları ayrıca metadata kimi.
- Menyu, düymə, link, tab və form nəzarətlərinə click/change/submit, input (dəyərsiz), focus in/out, təhlükəsiz klaviatura naviqasiyası, pointer-enter və scroll hadisələri.
- Açıq Shadow DOM ağacları və eyni-origin iframe sənədləri ayrıca frame qeydləri ilə müşahidə olunur; iframe URL-ləri və çərçivə metadata-sı snapshot-a daxil edilir.
- Form adları və field metadata-sı; daxil edilən dəyərlər saxlanmır.
- Fetch/XHR metodları, URL origin/path şablonları, query parametr adları və dəyərsiz inferred tipləri, header adları, body field adları və JSON request/response key/type sxemləri. Fetch `Request` obyektinin içindəki JSON və URL-encoded body üçün də məhdud ölçüdə sxem çıxarılır; body dəyərləri saxlanmır.
- `navigator.sendBeacon` çağırışları üçün URL, POST metodu və dəyərsiz body descriptor-u.
- Chrome `webRequest` lifecycle hadisələri: before-request, before-send-headers, headers-received, completed və error; requestId eyni sorğunun mərhələlərini əlaqələndirməyə kömək edir. Raw JSON request body 2 MB limitində parse edilə bilirsə, yalnız key/type sxemi saxlanır. Başqa API hostunun browser-level hadisələri üçün həmin dəqiq HTTPS origin ayrıca icazələndirilməlidir.
- WebSocket/EventSource URL metadata-sı; mesaj payload-ları saxlanmır.
- SPA route dəyişiklikləri (pushState, replaceState, hashchange, popstate), route query parametr adları/tipləri, Resource Timing, script/style siyahıları, storage key adları, IndexedDB DB ad/version və service worker metadata-sı.
- Portal origin-i və istifadəçinin ayrıca icazə verdiyi HTTPS API/CDN origin-lərindən yüklənmiş JS/MJS/CSS/source map/JSON/SVG/WASM/font resurslarının raw byte-ları ZIP-ə daxil edilir. Script/style kimi tanınan uzantısız bundle URL-ləri də namizəd kimi yoxlanır; service worker MIME allowlist-dən keçməyən faylları saxlamır. Əsas portal origin-i üçün credentials istifadə oluna bilər; əlavə host-lara credentials göndərilmir. Hər asset 32 MiB, bütün asset-lər birlikdə 256 MiB limitində stream ilə oxunur; 1,000 asset limiti də var.

## Həssas raw payload rejimi — 1.8.0

**DİQQƏT:** Popup-da **Həssas tam payload rejimi** seçib təsdiqlədikdə real məlumatlar şifrəsiz olaraq extension-un lokal IndexedDB-sinə və ixrac edilən JSON/ZIP-ə yazılır. Buraya parol/form dəyərləri, token, Authorization/Cookie/Set-Cookie, URL query-ləri, şəxsi məlumat, sənəd və qoşma daxil ola bilər. Yalnız səlahiyyətli istifadə və təşkilatın siyasəti çərçivəsində işlət. JSON-dakı base64 şifrələmə deyil. Agentə verməzdən əvvəl **bütün JSON-u, çıxarılan faylları və ZIP asset-lərini** təmizlə; browser Downloads və IndexedDB-dəki nüsxələri də unutma. Avtomatik redaksiya yoxdur.

Bu rejim əlavə olaraq aşağıdakıları qeyd etməyə çalışır:

- Page-world Fetch/XHR request və response body-ləri, page JS-nin görə bildiyi request/response header dəyərləri və tam URL-lər; binary hissələr base64 chunk-larla saxlanır. Fetch `Request` clone-u və XHR text/JSON/binary, FormData field və fayl hissələri də dəstəklənir. XHR `responseType=json` üçün saxlanan JSON yenidən serialize edildiyindən ilkin byte-larla eyni olmaya bilər.
- Chrome `webRequest` üçün icazə verilmiş hostlarda tam URL və Chrome-un göstərdiyi request/response header dəyərləri, browser request body prefix-i və form dəyərləri. Bəzi başlıqlar Chrome tərəfindən göstərilməyə bilər. `webRequest` response body vermir. Bu məlumatlar page hook nəticələrindən ayrıdır və request ID-lər eyni deyil.
- `sendBeacon` request body-si (brauzerin növbəyə qəbul cavabı ilə); səhifə tərəfindən yaradılan WebSocket-lərin daxil olan/çıxan mesajları və EventSource-un adi `message` hadisələri. Custom named EventSource hadisələri və worker-də yaradılan bağlantılar toplanmır.
- Başlanğıc və **manual snapshot** zamanı canlı DOM `outerHTML` (inline script daxil), açıq Shadow DOM HTML, form elementlərinin dəyərləri, əlçatan `document.cookie`, localStorage və sessionStorage. `HttpOnly` cookie `document.cookie` ilə görünmür, amma Chrome header capture-ında görünə bilər. IndexedDB və Cache Storage məzmunu, JS heap-i və closed shadow DOM toplanmır. Hər vacib yeni UI vəziyyətində manual snapshot çək.
- Statik asset URL-lərinin query-si raw rejimdə saxlanır və re-fetch zamanı istifadə edilir. Asset fetch yenə ayrıca GET-dir; cari səhifədəki orijinal response olduğuna zəmanət yoxdur. Redirect izlənmir, host/MIME/ölçü limitləri qüvvədədir.

**Praktik limitlər və doğrulama:** hər body istiqamətində və hər DOM faylında ən çox 16 MiB; multipart-da 200 hissə; browser-level body üçün 256 KiB prefix. 100,000 rekord, frame başına 3,000 qeyd və 64 Mi simvol bridge növbəsi, 1,000 asset və digər limitlər qalır. Artıq sabit 3,000 qeyd/dəqiqə filtri yoxdur, amma növbə, yaddaş və disk limitləri var. Frame-lər, opaque/CORS response-lar, əvvəldən baş vermiş, digər tab/worker/service worker trafiki, canlı stream-lər, müəyyən brauzer daxili request-ləri, əlavə hostlar, client certificate və bütün backend imkanları tam tutulmaya bilər. Başlanğıcdan sonra səhifəni yenilə; əvvəlki çağırışlar geriyə bərpa edilmir. `init.body` olaraq verilən ReadableStream tətbiqin stream-ini pozmamaq üçün oxunmur. Capture gecikə, limitlər və ya dayandırma zamanı hissələr itə bilər.

İxrac olunmuş JSON-dan hissələri lokal bərpa etmək üçün (çıxış qovluğu boş olmalıdır):

```bash
node extract-payloads.cjs /path/to/avis_raw_inventory.json /path/to/new-empty-payloads
```

`index.json` içində `requestId`, istiqamət, fayl, `problems`, `missing` və collector-in `truncated`/`unavailable`/`error` sahələrini yoxla. `.bin` faylları raw byte-lardır; uyğun text/JSON viewer ilə aça bilərsən. Hissə və ya bitmə qeydi itibsə, çıxarılan faylı tam hesab etmə. İxracdan öncə son sorğuların/asset-lərin bitməsini gözlə, sonra Dayandır → JSON və ZIP ixrac et. `raw-network`, `raw-body-chunk`, `raw-body-end` qeydləri də orijinal JSON-da qalır; təkcə çıxarılan `.bin` fayllarını təmizləmək **kifayət deyil**.

## Capture zamanı edilməli olanlar

Bu alət saytın bütün mümkün vəziyyətlərini özü kəşf etmir. Tam inventar üçün portalı insan kimi gəzmək lazımdır: hər əsas route-u aç, submenu və modal-ları ayrıca aç, cədvəl səhifələrini gəz, filtrləri yoxla, lazy-load üçün scroll et və görünüş dəyişəndən sonra snapshot al. Yalnız həmin sessiyada brauzerin həqiqətən çağırdığı endpoint-lər qeydə düşür.

## Məxfilik və təhlükəsizlik

**Bu paraqraf standart rejimə aiddir; aşağıdakı həssas rejimdə bu dəyərlər qəsdən toplanır.**

JWT, Authorization/Cookie dəyərləri, storage values, input values, request/response body dəyərləri, API response body-ləri, sənəd/qoşma binary-ləri və inline script mətnləri saxlanmır. JSON payload-ları yalnız key/type schema kimi yazılır. Uzun UUID, rəqəm və opaque ID-lər URL path-lərdə maskalanır. Bununla belə, görünən menyu/düymə/link etiketləri və bəzi HTML atributları saxlanır; orada əməkdaş, istifadəçi və ya vergi ödəyici adı ola bilər. Export-u başqa yerə göndərməzdən əvvəl yoxla və mümkün olduqda sınaq məlumatlarından istifadə et. ZIP-dəki raw JS/source map/JSON faylları da daxili endpoint və konfiqurasiya adlarını göstərə bilər; onları ictimai yerə paylaşma.

Extension heç bir düyməni avtomatik klikləmir və müşahidə edilən request-ləri məqsədli bloklamır/dəyişdirmir. Səhifəyə əlavə olunan JS wrapper-ları tətbiqin sürətinə, yaddaşına və nadir hallarda davranışına təsir edə bilər. Bununla belə asset toplamaq üçün ayrıca GET sorğuları göndərir; GET-in yan təsirsiz olması zəmanətli deyil. Yalnız icazəli mühitdə istifadə et. Sessiya başlanğıc tab ID-sini saxlayır; **Dayandır** və manual snapshot əmrləri həmin tab-ın uyğun frame-lərinə göndərilir. Mövcud sessiya Start düyməsini bağladığı üçün davam etdirmək əvəzinə export/silmə və yeni sessiya istifadə olunur. Əlavə API/CDN origin-i popup-dan yalnız dəqiq HTTPS host kimi, istifadəçinin kliklə verdiyi icazə ilə əlavə edilə bilər; wildcard host icazəsi soruşulmur. Xarici host-un raw statik faylları yalnız icazədən sonra götürülür və həmin host-a portal cookie-ləri göndərilmir.

## Limitlər — tam sayt dump-ı deyil

- Backend source code, verilənlər bazası, server-side route-lar və çağırılmamış endpoint-lər brauzerdən əldə edilmir.
- Yalnız açıq Shadow DOM və Chrome-un host icazəsi verdiyi iframe-lər gəzilir. Hazırda content script qeydiyyatı əsas portal origin-i üçün edilir; cross-origin iframe-in daxili UI-sı ayrıca konfiqurasiya və runtime test tələb edir. Closed Shadow DOM əldə edilmir.
- Açılmamış route, submenu, modal və ya istifadə olunmamış UI vəziyyəti inventarda olmayacaq.
- Əsas portal origin-indən statik fayllar endirilir; əlavə API/CDN host-ları yalnız istifadəçi dəqiq origin üçün icazə verdikdən sonra götürülə bilər.
- Standart rejimdə WebSocket/EventSource mesajları və API response body-ləri saxlanmır; həssas rejimdə aşağıda göstərilən sərhədlərlə toplanır.
- Yalnız cari capture sessiyası popup-dan ixrac olunur; əvvəlki sessiyanı itirməmək üçün yeni sessiya köhnəsi ixrac/silinənədək bloklanır.
- Metadata DOM snapshot limiti 14,000 node, avtomatik snapshot limiti frame başına 500-dür; manual snapshot bu avtomatik limitdən azaddır, amma sessiyanın 100,000 rekord limitinə daxildir. Asset limiti 1,000 fayl, hər fayl 32 MiB və cəmi 256 MiB-dır.
- Chrome host icazələri başlanğıcda yalnız istifadəçinin verdiyi portal origin-ini əhatə edir. Başqa API/CDN origin-ləri üçün popup-dakı sahəyə dəqiq `https://host` yazıb ayrıca icazə vermək lazımdır. Artıq yüklənmiş xarici resursları yenidən müşahidə etmək üçün səhifəni refresh et və həmin səhifəni yenidən gəz.

## İxrac

- **JSON**: sessiya, DOM/network/UI qeydləri və asset metadata.
- **ZIP**: yuxarıdakılar və yüklənmiş statik resursların raw faylları (`assets/` altında).

`temp.json` kimi Webpack dependency trace faylları ayrıca analiz artefaktlarıdır; onlar bu extension-un capture export-u sayılmır.


## Agent üçün export-u normallaşdırmaq

`node` quraşdırılmış kompüterdə capture JSON faylını repodakı offline analizatorla strukturlaşdır:

```bash
node analyze-export.cjs avis_raw_inventory.json avis-agent-inventory
```

Alət heç bir şəbəkə sorğusu etmir və capture asset-lərinin JavaScript kodunu icra etmir. Aşağıdakı faylları yaradır: `site-map.json`, `pages.json`, `controls.json`, `interactions.json`, `api-endpoints.json`, `api-contracts.json`, `assets-index.json`, `task-rows.json`, `coverage.json` və `unknowns.md`. Task type/status siyahısı interaktiv control olub-olmamasından asılı olmayaraq `data-row-key` metadata-sından çıxarılır. ZIP-dəki raw JS/CSS/source map faylları ayrıca yoxlanmalı və paylaşılmadan əvvəl həssas məlumat baxımından nəzərdən keçirilməlidir.

Selector-lar yalnız namizəddir; agent onları canlı portalda unikal və düzgün vəziyyətdə yoxlamalıdır. Interaction → network əlaqəsi 5 saniyəlik zaman pəncərəsinə əsaslanan ehtimaldır, qəti request ID korrelyasiyası deyil.

## Client fayllarından offline ilkin izlər

ZIP-i aç və bu əmri **etibarlı lokal mühitdə** işlət:

```bash
node analyze-assets.cjs /path/to/avis_raw_inventory.json /path/to/unzipped/assets asset-clues.json
```

Heç bir JS icra olunmur və şəbəkəyə çıxılmır. JS/CSS/JSON və parse edilən source map `sourcesContent` daxilində müəyyən `/api/` və `/member/` literal-ları axtarılır. Çıxışdakı hər nəticə yalnız **statik namizəddir**: istifadə olunduğunu, HTTP metodunu və ya cari versiyada işlədiyini sübut etmir. Dinamik string-lər və digər prefix-lər qaça bilər. Mənbə fayl adları və yollar həssas ola bilər; nəticəni paylaşmazdan əvvəl yoxla. Ölçü limitləri və oxuna bilməyən fayllar hesabatda göstərilir.

```bash
node --test tests/offline.test.cjs
```

## 1.8.0 etibarlılıq dəyişiklikləri

- Həssas body chunk-ları növbəti chunk oxunmadan əvvəl worker tərəfindən saxlanma təsdiqi gözləyir; rədd və timeout `truncated`/`error` kimi qeyd edilir. Bu, bütün məlumatın alındığına zəmanət vermir: səhifə ilə bridge arasındakı kanal autentifikasiya olunmur.
- Dayandırma zamanı mövcud body-lər və bridge/asset növbələri gözlənir. 20 saniyəlik producer timeout-u incomplete qeydi yarada bilər; bridge/asset timeout-u sessiyanı aktiv saxlayır və yenidən cəhd tələb edir. MV3, tab bağlanması, crash və ya popup bağlanması istisna deyil.
- Popup-dakı **Capture-ı yoxla** bəzi çatışmayan body, chunk və collector xətalarını tapır. `session.diagnostics` və `assetOutcomes` mümkün itkiləri göstərir; onların sıfır olması tamlıq sübutu deyil. `extract-payloads.cjs` əlavə `missing` hesabatı yaradır.
- Bridge bir asset mesajındakı ilk 100 URL ilə məhdudlaşmır; 100-lük qruplara bölür. Source map daxil bütün worker asset nəticələri hesablanır. Raw rejimdə tanınan statik uzantı + `text/plain`/`application/octet-stream` resursları da qəbul edilir.
- Auto snapshot limiti 500/frame, rekord limiti 100,000, asset limiti 1,000 fayl / 32 MiB fayl / 256 MiB cəm oldu. Böyük export RAM/disk və Chrome limitlərinə ilişə bilər; qısa sessiyalar istifadə et.
- Sintetik Chromium səhifəsində real Fetch/XHR, böyük parçalar, imtina və popup yoxlaması test edildi; extension API-ləri mock idi. Worker testində fake IndexedDB/Chrome API istifadə edilib. Real Chrome extension lifecycle və AVIS portalı hələ yoxlanmayıb.

## 1.6.0 düzəlişləri (tarixi; yuxarıdakı 1.8.0 rejimi əlavə edilib)

- İlkin injection zamanı bridge əvvəl qoşulur; səhifəni sonradan yeniləmək hələ də lazımdır və ilk hadisələrin hamısına zəmanət vermir.
- 2 MB mesaj limitindən böyük DOM snapshot-ları səssizcə tam itirmək əvəzinə ölçüyə uyğun kəsilir və `dom.truncated`/`truncationReason` ilə işarələnir. Bundan sonra yenə də ötürülməmə mümkündür.
- ZIP asset fayl yollarında hash prefiksi toqquşmaları azaldır; asset fetch redirect-ləri izlənmir. Yeni offline asset analizatoru əlavə edildi.
- WebSocket/EventSource konstruktorlarının statik xassələri və subclass davranışı qorunur; analizatorun zaman korrelyasiyası parse edilmiş vaxtla sıralanır.
- Başlatma yarımçıq uğursuz olarsa sessiya artıq avtomatik silinmir. Dayandırılmış sessiyada `assetOutcomes` tamamlanmış asset batch-lərinin təxmini nəticələrini göstərir; bütün itkiləri əhatə etmir.
- Lokal Node testləri əlavə edildi. Portal, Chrome extension lifecycle, icazələr və real şəbəkə hələ sınaqdan keçirilməyib. Ətraflı iş planı: [DEEP-REVIEW.md](DEEP-REVIEW.md).

## 1.5.0 dəyişiklikləri

- Statik asset seçimi artıq .js kimi uzantıları olan URL-lərlə məhdudlaşmır: Resource Timing-də script/css kimi işarələnən və ya səhifənin script, stylesheet, modulepreload və script-preload elementlərində göstərilən uzantısız resurslar da yoxlanır.
- İcazəli origin, HTTPS, API/file/download/attachment istisnaları və MIME allowlist yoxlamaları saxlanır. Uzantısız URL yalnız browser tərəfindən script/style namizədi kimi seçiləndə göndərilir.
- Resource Timing buffer 2,000 entry-ə qaldırılır ki, uzun SPA sessiyalarında sonradan yüklənən bundle-lar daha az itirilsin.
- Əsas AVIS extension-unda taskType etiketi artıq mövcud idi; 1.2.0 düzəlişi checkbox/seçim sütununu ötürərək ilk uyğun məzmun xanasında kiçik yaşıl lowercase etiket göstərir.

Raw Capture-in özündə task list UI dəyişdirilmir; taskType etiketləmə əsas AVIS extension-un vizual əlavəsidir.
