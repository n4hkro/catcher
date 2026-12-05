# Catcher 2.4.5

Chrome Manifest V3 extension: seçilmiş sayt tabının DOM inventarı, istifadəçi hadisələri və şəbəkə tarixçəsi; əlavə dərin rejimdə brauzerin saxladığı kod, cavablar, storage və runtime vəziyyəti.

## Quraşdırma və istifadə

Hazır paket: [dist/catcher-2.4.5-chrome.zip](dist/catcher-2.4.5-chrome.zip). ZIP-i çıxarın, Chrome-da `chrome://extensions` → Developer mode → Load unpacked ilə qovluğu seçin. Minimum Chrome versiyası 125-dir. Bu buraxılış Chromium 159-da yoxlanılıb.

Sayt tabında Catcher-i açın, rejimi seçin və **Başlat** düyməsinə basın. İlk yüklənmə trafiki üçün sessiya başladıqdan sonra səhifəni yeniləyin. Lazım olan bölmələri açın; əlavə API/CDN origin-lərinə popup-dan icazə verin. **Snapshot**, sonra **Dayandır** və **ZIP** seçin. JSON ixracı yalnız inventarı verir; ZIP məzmun fayllarını, HAR, WARC və əhatə hesabatını da saxlayır.

Hər iki rejim səhifə mətnini, DOM atributlarını və storage açarlarının metadatasını oxuyur; bunlar da həssas məlumat ehtiva edə bilər. Dərin rejim əlavə olaraq tam URL, cookie, sorğu/cavab, forma və sayt yaddaşını saxlaya bilər; bəyan edilmiş icazəli source map-lərə məhdud GET göndərir. Ətraflı davranış və sərhədlər [capture sənədində](docs/RESEARCH-AND-CAPTURE.md) verilib.

2.4.5 IndexedDB snapshot-unda qalan büdcə növbəti dəyəri kodlamağa çatmayanda collection və cursor oxunuşunu dayandırır. Bu, sıx Array/Object/Map/Set dəyərlərinin çoxsaylı hesablanmamış `Truncated` marker-ləri ilə böyüməsini aradan qaldırır; natamamlıq açıq göstərilir və saytın yaddaşı dəyişdirilmir. API və IndexedDB formatı dəyişmir. [Tam audit hesabatı](docs/AUDIT-2026-12-05-PROTOCOL.md) reproduksiya və test nəticələrini verir; [2.4.4 auditi](docs/AUDIT-2026-12-05-COMPREHENSIVE.md) tarixçə kimi saxlanır.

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

Unpacked build `.output/chrome-mv3/`, ZIP `.output/catcher-2.4.5-chrome.zip` daxilində yaranır. CI Ubuntu üzərində lint, type-check, unit/browser testləri, dependency audit və ZIP build işlədir. Oxlint konfiqurasiyası collection snapshot spread-lərini və test array quruluşunu stil qaydası kimi məcbur etmir; `site.ts` içində control simvollarını rədd edən regex qəsdən saxlanır.

Buraxılışın bütün yoxlamalarından sonra:

```powershell
Copy-Item -LiteralPath .output/catcher-2.4.5-chrome.zip -Destination dist/catcher-2.4.5-chrome.zip
npm run verify:release -- --update
npm run verify:release
```

Verifier testləri işə salmır; paket/build uyğunluğu, CRC, manifest, versiya və mənbə fingerprint-ini yoxlayır. Verification JSON-larındakı test nəticələri ayrıca icra əsasında yenilənməlidir. Fingerprint xam fayl baytlarından hesablandığı üçün checkout-un line-ending çevrilməsi fingerprint-i dəyişə bilər; paylanmış ZIP-in SHA-256-sı ayrıca saxlanır.

## Offline analiz

```powershell
npm run analyze -- inventory.json EMPTY_OUTPUT_DIR
npm run assets -- inventory.json ASSETS_DIR OUTPUT.json
npm run assets -- LOCAL_FILE OUTPUT.json
npm run extract -- legacy-v1.json EMPTY_OUTPUT_DIR
```

`ASSETS_DIR` çıxarılmış ZIP-in `assets` qovluğudur. Analiz sayt JavaScript-ini icra etmir. Source map bölmələri yalnız daxilində map olduqda açılır; external section və sourceRoot URL-ləri yüklənmir. İxrac tam offline replay mühərriki deyil. Qalan brauzer, ölçü, runtime və storage məhdudiyyətləri [auditdə](docs/AUDIT-2026-12-05-PROTOCOL.md) və ixracın `coverage.json` faylındadır.
