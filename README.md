# Catcher 2.7.1

Chrome Manifest V3 extension: bütün açıq və toplama zamanı açılan HTTP/HTTPS tablarının DOM inventarı, istifadəçi hadisələri və şəbəkə tarixçəsi; dərin rejimdə brauzerin saxladığı kod, cavablar, storage və runtime vəziyyəti.


2.7.1 böyük sessiyaların və chunk-lanmış faylların silinməsini davam etdirilən, irəliləyişi saxlayan arxa plan işinə keçirir. İdarəetmə paneli bağlansa və ya extension worker yenidən başlasa da silinmə davam edir; xəta olduqda yenidən başlatmaq mümkündür. Silinmə aktiv ixracla toqquşmur. Frame və worker bağlandıqdan sonra köhnəlmiş CDP oxularının təkrarlanması, tamamlanmış sorğuların yanlış pending qalması, axın başlanğıc xətalarının anlaşılmaz göstərilməsi və qeydlərin təsdiqsiz növbədən düşməsi düzəldilib.

2.7.0 sessiya üzrə 128 MiB / 1000 fayl / 100 000 hadisə tavanlarını aradan qaldırır. Böyük body-lər IndexedDB-də journal və 256 KiB chunk-larla saxlanır; incremental SHA-256, yarımçıq yazıların bərpası, tablararası yazı növbəsi və səhifələnmiş ixrac var. Hissəli ZIP ixracı ayrıca ZIP64 həcmlərinə yazır, SHA-256 checkpoint ilə davam edir və `npm run assemble` ilə yoxlanaraq birləşdirilir. WebTransport/WebRTC DataChannel üçün yalnız metadata saxlanır; sayt payload-u dəyişdirilmir. Storage Buckets üçün mövcud metadata/cache oxunur, bucket yaradılmır. Kvota icazəsi disk boşluğunu artırmır. Brauzerin bütöv cavab verdiyi əməliyyatların RAM qoruma hədləri qalır.

**Kompakt ZIP** original məzmunu bir nüsxə saxlayır; **Uyğunluq ZIP** HAR/WARC və əvvəlki qovluqları da yaradır. **Hissəli ZIP** qovluğa 64 MiB-lıq ZIP64 hissələri və yoxlama məlumatı yazır; eyni qovluqdan davam etmək mümkündür. İxrac diskə yazılır, ləğv edilə və əvvəldən təkrar başlana bilər. **Qeydlər** səhifəsi bütün sessiyada axtarış aparır və 100 nəticə göstərir. Vaxt/məzmun büdcəsi seçə bilərsiniz; boş sahə məhdudiyyət qoymur. Büdcədə qəbul edilmiş işlərin tamamlanması üçün aşma mümkündür. Müvəqqəti ixracları Qeydlər səhifəsindən təmizləyin. Əhatə seçimindən bütün tablar və ya tək tab/origin rejimini seçin.

Audit, migration/rollback və qalan işlər: [2.7.1 audit](docs/AUDIT-2.7.1.md), [2.7.0 audit](docs/AUDIT-2.7.0.md), [capability matrisi](docs/CAPABILITIES-2.7.0.md), [yoxlama](docs/verification-2.7.1.json). Master tapşırığın bütün uzunmüddətli qəbul matrisi tamamlanmış hesab edilmir. DB schema 2 köhnə Blob sessiyalarını oxuyur; köhnə binary ilə yerində downgrade dəstəklənmir. Yeniləmədən/rollback-dən əvvəl sessiyaları ixrac edin.

## Quraşdırma və istifadə

Hazır paket: [dist/catcher-2.7.1-chrome.zip](dist/catcher-2.7.1-chrome.zip). Açılmış build `.output/chrome-mv3/` qovluğundadır. Chrome-da `chrome://extensions` → Developer mode → Load unpacked ilə qovluğu seçin. Mövcud quraşdırmanı yeniləmək üçün əvvəl sessiyanı dayandırın, faylları əvvəlki eyni qovluqda yeniləyib Reload edin. Ayrı qovluq fərqli extension ID/storage yarada bilər; köhnə sessiyalar avtomatik köçmür. Popup-da `v2.7.1` görünməlidir. Minimum Chrome versiyası 158-dir. 125 sınağında attach və inherited frame davranışı qəbul meyarlarını ödəmədi.

Sayt tabında Catcher-i açın, switch-lərlə rejimi seçin və **Başlat** düyməsinə basın. Chrome-un HTTP/HTTPS saytları üçün istədiyi icazəni verin. Bütün pəncərələrdə açıq və sonradan açılan sayt tabları avtomatik qoşulur. İlk istifadə üçün Dərin toplama açıqdır; sonrakı seçimlər yadda saxlanır. Aktiv sessiya zamanı switch-lər həmin sessiyanın həqiqi rejimini göstərir və dayandırılanadək dəyişdirilmir. Panelin və ya bir tabın bağlanması sessiyanı bitirmir. Statik resurs switch-i DevTools açıq olduqda işləyən əlavə toplama yoludur. İlk yüklənmə trafiki üçün sessiya başladıqdan sonra tabları yeniləyin. **Snapshot** bütün izlənən tabları saxlayır; **Dayandır**, sonra **ZIP yüklə** seçin. JSON ixracı inventarı saxlayır. Kompakt ZIP original fayllar və JSON/JSONL metadata verir; Uyğunluq ZIP əlavə HAR, WARC və əhatə hesabatını saxlayır.

Hər iki rejim səhifə mətnini, DOM atributlarını və storage açarlarının metadatasını oxuyur; bunlar da həssas məlumat ehtiva edə bilər. Dərin rejim əlavə olaraq tam URL, cookie, sorğu/cavab, forma və sayt yaddaşını saxlaya bilər; bəyan edilmiş icazəli source map-lərə məhdud GET göndərir. Ətraflı davranış və sərhədlər [capture sənədində](docs/RESEARCH-AND-CAPTURE.md) verilib.

2.5.0 bütün tabların ayrı debugger-lərlə izlənməsini, tab mənbəyinin ixracda saxlanmasını və aydın switch panelini əlavə edir. İzlənən və əlçatmaz tablar görünür; bir tabın xətası digərlərinin toplamasını dayandırmır. [Toplama və GUI qeydləri](docs/TABS-AND-UI-2.5.0.md). Əvvəlki [2.4.8 toplama düzəlişləri](docs/CAPTURE-FIXES-2.4.8.md) saxlanır. Brauzerin daxili səhifələri, qoşulmadan əvvəlki trafik və runtime/storage limitlərinə görə natamam qalan hissələr hesabatlandırılır.

## Mənbədən build və yoxlama

Node `^24.15.0 || >=26.0.0` və npm tələb olunur.

```powershell
npm ci
npm run lint
npm run typecheck
npm test
npx playwright-core install chromium
npm run test:browser
npm audit
npm run bench:export
npm run zip
```

Unpacked build `.output/chrome-mv3/`, ZIP `.output/catcher-2.7.1-chrome.zip` daxilində yaranır. CI Ubuntu və Windows üçün lint, type-check, unit/browser testləri, dependency audit və ZIP build ilə konfiqurasiya edilib. Oxlint konfiqurasiyası collection snapshot spread-lərini və test array quruluşunu stil qaydası kimi məcbur etmir; `site.ts` içində control simvollarını rədd edən regex qəsdən saxlanır.

Buraxılışın bütün yoxlamalarından sonra:

```powershell
Copy-Item -LiteralPath .output/catcher-2.7.1-chrome.zip -Destination dist/catcher-2.7.1-chrome.zip
npm run verify:release -- --update
npm run verify:release
```

Verifier testləri işə salmır; paket/build uyğunluğu, CRC, manifest, versiya və mənbə fingerprint-ini yoxlayır. Verification JSON-larındakı test nəticələri ayrıca icra əsasında yenilənməlidir. Fingerprint xam fayl baytlarından hesablandığı üçün checkout-un line-ending çevrilməsi fingerprint-i dəyişə bilər; paylanmış ZIP-in SHA-256-sı ayrıca saxlanır.

## Offline analiz

```powershell
npm run analyze -- EXTRACTED_ARCHIVE_DIR EMPTY_OUTPUT_DIR
npm run analyze -- inventory.json EMPTY_OUTPUT_DIR
npm run assets -- EXTRACTED_ARCHIVE_DIR ASSETS_DIR OUTPUT.json
npm run assets -- LOCAL_FILE OUTPUT.json
npm run extract -- legacy-v1.json EMPTY_OUTPUT_DIR
```

`ASSETS_DIR` çıxarılmış ZIP-in `assets` qovluğudur. Hissəli ixracı tamamlamaq üçün əvvəl hissəli rejimi seçin, ixracı dayandırın və eyni sessiyanın eyni qovluğunu yenidən seçin. Tamamlanmış hissələri birləşdirib SHA-256 ilə yoxlamaq üçün `npm run assemble -- VOLUMES_DIRECTORY EMPTY_OUTPUT_DIRECTORY` işlədin. Analiz sayt JavaScript-ini icra etmir. Source map bölmələri yalnız daxilində map olduqda açılır; external section və sourceRoot URL-ləri yüklənmir. İxrac tam offline replay mühərriki deyil. Qalan brauzer, ölçü, runtime və storage məhdudiyyətləri [auditdə](docs/AUDIT-2.7.1.md) və ixracın `coverage.json` faylındadır.

Uzun yoxlamalar: `npm run test:stress` (10 000 fərqli asset, 1 000 000 hadisə, 1 GiB+ unikal byte) və `npm run test:soak` (20 tab, 120 saniyə; `CATCHER_STRESS_TABS`, `CATCHER_SOAK_SECONDS` ilə dəyişir). Bunlar product tavanı deyil.
