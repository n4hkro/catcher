# AVIS Raw Capture

Chrome Manifest V3 extension. Portalda analiz və avtomatlaşdırma aparmır; AVIS/KARG-də istifadəçinin real brauzer gedişi zamanı görünən UI, route, network metadata və yüklənmiş statik client resurslarını lokal saxlayıb JSON/ZIP ixrac edir.

Texniki təhvil və export sxemi: [AGENT-HANDOFF.md](AGENT-HANDOFF.md). Kod baxışının detalları və məhdudiyyətlər: [AUDIT.md](AUDIT.md).

## Quraşdırma

**Versiya:** 1.5.0 (statik kod baxışı aparılıb; canlı portal sınağı hələ tələb olunur).

1. Reponu endir.
2. Chrome-da `chrome://extensions` → Developer mode → Load unpacked.
3. `raw-capture` qovluğunu seç.
4. AVIS/KARG HTTPS portalını aç.
5. Extension popup-da **Capture başlat** bas və yalnız açıq portal origin-i üçün icazə ver.
6. Capture zamanı portalın bölmələrinə özün keç. Sol menyuları, tabları, dropdown-ları, accordion-ları və modalları aç.
7. Cədvəllərdə səhifələmə, filtrlər və axtarışlarla maraqlandığın görünüşləri yarat; uzun səhifələrdə aşağıya scroll et ki, lazy-loaded kontent yüklənsin.
8. Lazım olduqda **Bu səhifənin snapshot-ını çək** istifadə et. Bitirdikdə **Dayandır** et.
9. Əvvəlcə JSON və ZIP ixrac et. Sonra sessiyanı **Sil** ilə təmizlə; yalnız bundan sonra yeni sessiya başlat.

## Toplanan məlumat

- DOM node ağacı, parent-child əlaqələri, görünmə statusu, təhlükəsiz atributlar, test ID-lər və interaktiv UI etiketləri; HTML table/ARIA grid başlıqları ayrıca metadata kimi.
- Menyu, düymə, link, tab və form nəzarətlərinə click/change/submit, input (dəyərsiz), focus in/out, təhlükəsiz klaviatura naviqasiyası, pointer-enter və scroll hadisələri.
- Açıq Shadow DOM ağacları və eyni-origin iframe sənədləri ayrıca frame qeydləri ilə müşahidə olunur; iframe URL-ləri və çərçivə metadata-sı snapshot-a daxil edilir.
- Form adları və field metadata-sı; daxil edilən dəyərlər saxlanmır.
- Fetch/XHR metodları, URL origin/path şablonları, query parametr adları və dəyərsiz inferred tipləri, header adları, body field adları və JSON request/response key/type sxemləri. Fetch `Request` obyektinin içindəki JSON və URL-encoded body üçün də məhdud ölçüdə sxem çıxarılır; body dəyərləri saxlanmır.
- `navigator.sendBeacon` çağırışları üçün URL, POST metodu və dəyərsiz body descriptor-u.
- Chrome `webRequest` lifecycle hadisələri: before-request, before-send-headers, headers-received, completed və error; requestId eyni sorğunun mərhələlərini əlaqələndirməyə kömək edir. Raw JSON request body 2 MB limitində parse edilə bilirsə, yalnız key/type sxemi saxlanır. Başqa API hostunun browser-level hadisələri üçün həmin dəqiq HTTPS origin ayrıca icazələndirilməlidir.
- WebSocket/EventSource URL metadata-sı; mesaj payload-ları saxlanmır.
- SPA route dəyişiklikləri (pushState, replaceState, hashchange, popstate), route query parametr adları/tipləri, Resource Timing, script/style siyahıları, storage key adları, IndexedDB DB ad/version və service worker metadata-sı.
- Portal origin-i və istifadəçinin ayrıca icazə verdiyi HTTPS API/CDN origin-lərindən yüklənmiş JS/MJS/CSS/source map/JSON/SVG/WASM/font resurslarının raw byte-ları ZIP-ə daxil edilir. Script/style kimi tanınan uzantısız bundle URL-ləri də namizəd kimi yoxlanır; service worker MIME allowlist-dən keçməyən faylları saxlamır. Əsas portal origin-i üçün credentials istifadə oluna bilər; əlavə host-lara credentials göndərilmir. Hər fayl 8 MB, bütün asset-lər birlikdə 100 MB limitində stream ilə oxunur.

## Capture zamanı edilməli olanlar

Bu alət saytın bütün mümkün vəziyyətlərini özü kəşf etmir. Tam inventar üçün portalı insan kimi gəzmək lazımdır: hər əsas route-u aç, submenu və modal-ları ayrıca aç, cədvəl səhifələrini gəz, filtrləri yoxla, lazy-load üçün scroll et və görünüş dəyişəndən sonra snapshot al. Yalnız həmin sessiyada brauzerin həqiqətən çağırdığı endpoint-lər qeydə düşür.

## Məxfilik və təhlükəsizlik

JWT, Authorization/Cookie dəyərləri, storage values, input values, request/response body dəyərləri, API response body-ləri, sənəd/qoşma binary-ləri və inline script mətnləri saxlanmır. JSON payload-ları yalnız key/type schema kimi yazılır. Uzun UUID, rəqəm və opaque ID-lər URL path-lərdə maskalanır. Bununla belə, görünən menyu/düymə/link etiketləri və bəzi HTML atributları saxlanır; orada əməkdaş, istifadəçi və ya vergi ödəyici adı ola bilər. Export-u başqa yerə göndərməzdən əvvəl yoxla və mümkün olduqda sınaq məlumatlarından istifadə et. ZIP-dəki raw JS/source map/JSON faylları da daxili endpoint və konfiqurasiya adlarını göstərə bilər; onları ictimai yerə paylaşma.

Extension heç bir düyməni avtomatik klikləmir, state dəyişdirən API çağırmır və request-ləri bloklamır/dəyişdirmir. Sessiya başlanğıc tab ID-sini saxlayır; **Dayandır** və manual snapshot əmrləri həmin tab-ın uyğun frame-lərinə göndərilir. Mövcud sessiya Start düyməsini bağladığı üçün davam etdirmək əvəzinə export/silmə və yeni sessiya istifadə olunur. Əlavə API/CDN origin-i popup-dan yalnız dəqiq HTTPS host kimi, istifadəçinin kliklə verdiyi icazə ilə əlavə edilə bilər; wildcard host icazəsi soruşulmur. Xarici host-un raw statik faylları yalnız icazədən sonra götürülür və həmin host-a portal cookie-ləri göndərilmir.

## Limitlər — tam sayt dump-ı deyil

- Backend source code, verilənlər bazası, server-side route-lar və çağırılmamış endpoint-lər brauzerdən əldə edilmir.
- Yalnız açıq Shadow DOM və Chrome-un host icazəsi verdiyi iframe-lər gəzilir. Hazırda content script qeydiyyatı əsas portal origin-i üçün edilir; cross-origin iframe-in daxili UI-sı ayrıca konfiqurasiya və runtime test tələb edir. Closed Shadow DOM əldə edilmir.
- Açılmamış route, submenu, modal və ya istifadə olunmamış UI vəziyyəti inventarda olmayacaq.
- Əsas portal origin-indən statik fayllar endirilir; əlavə API/CDN host-ları yalnız istifadəçi dəqiq origin üçün icazə verdikdən sonra götürülə bilər.
- WebSocket/EventSource mesajları və API response body-ləri saxlanmır.
- Yalnız cari capture sessiyası popup-dan ixrac olunur; əvvəlki sessiyanı itirməmək üçün yeni sessiya köhnəsi ixrac/silinənədək bloklanır.
- DOM snapshot limiti 14,000 node, hər səhifə/frame üçün maksimum 180 snapshot, sessiya üzrə 50,000 rekord, 500 asset, hər asset üçün 8 MB və ümumilikdə 100 MB-dır.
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

## 1.5.0 dəyişiklikləri

- Statik asset seçimi artıq .js kimi uzantıları olan URL-lərlə məhdudlaşmır: Resource Timing-də script/css kimi işarələnən və ya səhifənin script, stylesheet, modulepreload və script-preload elementlərində göstərilən uzantısız resurslar da yoxlanır.
- İcazəli origin, HTTPS, API/file/download/attachment istisnaları və MIME allowlist yoxlamaları saxlanır. Uzantısız URL yalnız browser tərəfindən script/style namizədi kimi seçiləndə göndərilir.
- Resource Timing buffer 2,000 entry-ə qaldırılır ki, uzun SPA sessiyalarında sonradan yüklənən bundle-lar daha az itirilsin.
- Əsas AVIS extension-unda taskType etiketi artıq mövcud idi; 1.2.0 düzəlişi checkbox/seçim sütununu ötürərək ilk uyğun məzmun xanasında kiçik yaşıl lowercase etiket göstərir.

Raw Capture-in özündə task list UI dəyişdirilmir; taskType etiketləmə əsas AVIS extension-un vizual əlavəsidir.
