# Raw Capture

Raw Capture 2.0 istifadəçinin seçdiyi Chrome tabında açılan saytın inventarını çıxarır. Sessiyanı başladanda cari sənədin quruluşunu yazır. Sonrakı səhifə keçidləri, DOM dəyişiklikləri, istifadəçi hərəkətləri və brauzerin gördüyü sorğular eyni sessiyaya əlavə olunur. Hər qeyd vaxt, mənbə, frame və mümkün olduqda sənəd identifikatoru daşıyır.

## Quraşdırma

[Hazır Chrome ZIP-i](dist/raw-capture-2.0.0-chrome.zip) brauzerə quraşdırmaq üçün kifayətdir. Mənbədən yığmaq üçün Chrome 120+ və Node.js 24.15+ (24.x LTS) istifadə edin.

```sh
npm ci
npm run build
```

Chrome-da `chrome://extensions` açın, **Developer mode → Load unpacked** seçin və **.output/chrome-mv3** qovluğunu göstərin. Hazır brauzer ZIP-i üçün `npm run zip` işlədin. Paylanmış ZIP-dən quraşdırarkən əvvəlcə onu ayrıca qovluğa çıxarın.

## Sessiya və ixrac

1. HTTP və ya HTTPS səhifəsini açın. Əlavə panelində **Başlat** seçin və sayt icazəsini təsdiqləyin. Saytda normal işlədikcə əlavə arxa planda qeyd aparır.
2. Statik faylların məzmunu lazımdırsa, başlamazdan əvvəl müvafiq xananı işarələyin və həmin tabın DevTools pəncərəsini açıq saxlayın. İlkin səhifə yüklənməsini qeyd etmək üçün sessiya başlayandan sonra səhifəni yeniləyin. Ayrı iframe və ya CDN üçün tam origin yazıb **İcazə ver** düyməsini seçin. Sessiya sxem, host və portu yoxlayır.
3. **Snapshot** həmin andakı sənədi yenidən oxuyur. **Dayandır** gözləyən səhifə qeydlərini yazıb sessiyanı bağlayır. Bitmiş sessiyanı seçin və **JSON** və ya **ZIP** düyməsini basın. Açılan ayrıca tabda **Faylı saxla** seçin və bitənədək tabı açıq saxlayın.

JSON sessiyanı, hadisələri, itki sayğaclarını və fayl indeksini saxlayır. ZIP-ə həmçinin `assets/<sha256>` altında statik fayllar daxil olur. Eyni məzmun bir dəfə saxlanılır, fərqli URL-lərdən müşahidələr ayrıca qeydə alınır. DevTools mətn cavabları yenidən UTF-8 ilə kodlaşdırılır. Hash arxivdə saxlanılan baytlara aiddir.

## Əhatə

| Sahə | Çıxışda nə görünür |
| --- | --- |
| Səhifə quruluşu | Element və valideyn ID-si, teq, semantik rol, seçilmiş atributlar, əlçatan ad, açıq Shadow DOM və template elementləri. Hər snapshot-un sonunda say və tamamlanma göstəricisi var. |
| Dəyişən interfeys | Əlavə olunan və silinən elementlər, izlənən atributlar, fokus, klik, submit, scroll, naviqasiya düymələri, checkbox və seçim vəziyyəti, fayl sahəsində seçilən faylların sayı. |
| Sənəd və resurslar | Frame, link, forma, cədvəl, şəkil, skript, stil, CSSOM qayda sayı, şrift, media, subtitr, SVG, JSON-LD tipi və animasiya metadatası. |
| Naviqasiya və şəbəkə | Tam səhifə və SPA keçidləri, sorğu ID-si, metod, brauzerin resurs növü, URL yolu və parametr adları, status, redirect, keş, MIME, başlıq adları və xətalar. Resource Timing təkrar yükləmələrin vaxt və ölçülərini ayrı saxlayır. |
| Brauzer vəziyyəti | Local/session storage açar adları, IndexedDB bazalarının ad və versiyaları, keş adları və service worker qeydiyyatı. Brauzer bildirdikdə CLS, INP və LCP göstəriciləri. |
| Statik fayllar | DevTools seçimi aktiv olanda icazəli origin-dən alınmış uyğun JS, CSS, source map, SVG, WASM, şəkil, şrift, manifest və VTT cavabları. Toplayıcı həmin sorğunu təkrarlamadan DevTools-un təqdim etdiyi məzmunu oxuyur. |

Backend kodu, açılmamış səhifələr, qapalı Shadow DOM, brauzerin öz dialoqları və fayl seçici pəncərəsinin daxili vəziyyəti müşahidədən kənardadır. Bundle-dan analiz edilən modulun saytda icra olunduğunu yalnız statik analizlə təsdiqləmək mümkün deyil. Sessiya şifrə, forma mətnini, cookie, Authorization dəyərini, WebSocket mesajlarını, ümumi sorğu/cavab gövdələrini və istifadəçinin seçdiyi sənədin baytlarını toplamır. Link, DOM və Resource Timing qeydləri icazəli səhifənin istinad etdiyi başqa hostun ünvanını göstərə bilər.

Bir snapshot üçün 14 000 element, sessiya üçün 100 000 hadisə, fayl başına 8 MiB və sessiyada ümumilikdə 1 000 fayl / 128 MiB hədd var. Limitə çatdıqda və ya əlçatan frame yazıla bilmədikdə məlum itkilər sessiyanın `losses` sahəsinə düşür. Sıfır itki sayğacı bütün saytın müşahidə edildiyini təsdiqləmir. Sessiya başlamazdan əvvəl bitmiş hadisələr, qapanan sənədin göndərə bilmədiyi son qeydlər və DevTools-un vermədiyi məzmun çatışmaya bilər.

## Lokal analiz

```sh
npm run analyze -- inventory.json hesabat/
npm run assets -- site-bundle.js bundle-analizi.json
npm run assets -- inventory.json assets/ resurs-analizi.json
npm run extract -- kohne-v1.json senedler/
```

Birinci əmr səhifələr, idarəetmə elementləri, şəbəkə, qarşılıqlı əlaqələr və əhatə üzrə JSON hesabatları yazır. İkinci əmr yerli faylı oxuyur. Üçüncü əmr ZIP-dən çıxarılmış inventar və faylları uyğunlaşdırır, SHA-256-nı yoxlayır və hər fayl üzrə nəticə və ya xəta verir. Analiz üçün yüklənmiş JS icra edilmir. Çıxış qovluqları boş olmalıdır, JSON çıxış faylları isə yeni olmalıdır.

| Analiz | Tətbiq edilən hissə |
| --- | --- |
| JS modulları və sintaksis | es-module-lexer import/export qeydləri, Babel parser yuxarı səviyyəli ifadələr, trace-mapping source map sətirləri |
| CSS və sənəd strukturu | CSSTree qaydalar, xüsusiyyətlər və URL-lər, jsdom və Mozilla Readability HTML strukturu və məqalə metadatası |
| Məlumat formatları | Papa Parse CSV/TSV, GraphQL parser, WebVTT parser, Apache Arrow, hyparquet, MessagePack, Mapbox Vector Tile və PbfReader |
| Fayllar | PDF.js səhifə sayı və mündəricat, ExcelJS vərəq ölçüləri, Mammoth DOCX mətni, WebAssembly import/export metadatası, file-type fayl imzası |

PDF, Office və digər lokal fayl parserlərinə faylı özünüz də verə bilərsiniz. Canlı əlavənin statik cavab filtri lokal parserlərin oxuya bildiyi formatlardan daha dardır.

### 1.8 arxivləri

`analyze` həm V2, həm də `AVIS_RAW_CAPTURE_V1` JSON inventarından ortaq struktur qeydlərini oxuyur. `extract` əvvəlki ixraclarda ardıcıllığı və ölçüsü təsdiqlənən `form-file` hissələrini bərpa edir, natamam hissələri indeksdə göstərir. V2 ayrıca IndexedDB istifadə edir. Mövcud 1.8 sessiyalarını yüksəltmədən əvvəl 1.8-də ixrac edin. [1.8 mənbə ağacı](https://github.com/orkhust/raw-capture/tree/452fe760fb7c4cefafeec15ee69855ebae467746)

## Arxitektura və yoxlama

WXT popup, ixrac səhifəsi, DevTools səhifəsi, content script və MV3 service worker-i ayrı yığır. TypeScript və Valibot proseslərarası mesajlar üçün eyni sxemdən istifadə edir. `src/capture` DOM və brauzer müşahidələrini, `src/storage` isə idb üzərindən tranzaksiyaları idarə edir. `src/export` zip.js ilə arxivi axın şəklində yazır. Ağır fayl parserləri `cli/` daxilində işləyir. Repo seçimləri, alternativlər və baxılmış kod sətirləri araşdırma sənədindədir. [İnteqrasiya araşdırması](INTEGRATION-RESEARCH.md)

```sh
npm run typecheck
npm test
npx playwright-core install chromium
npm run test:browser
```

`test:collector` həqiqi Chromium səhifəsində yığılmış content script-i sınaqdan keçirir və mesaj daşıyıcısını test adapteri ilə əvəz edir. `test:browser` əlavə olaraq paketlənməmiş əlavəni müvəqqəti profildə yoxlayır. Yalnız test nüsxəsinə lokal test saytı üçün əvvəlcədən icazə verilir. Başqa uyğun Chromium quruluşu üçün `CHROMIUM_EXECUTABLE` təyin edilə bilər.
