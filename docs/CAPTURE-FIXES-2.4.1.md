# Catcher 2.4.1 — iframe və resurs diaqnostikası

4 dekabr 2026.

## Düzəldilən problem

Sayta aid `src`-siz iframe-in URL-si Chromium-da `about:blank` olur, amma onun security origin-i ana səhifədən miras qalır. Köhnə yoxlama yalnız HTTP/HTTPS URL-ni müqayisə etdiyindən belə frame-i rədd edir, DOM sənədini çıxarır və bütün səhifənin MHTML arxivini buraxırdı. Bu hal lokal Chromium-da təkrarlanıb: brauzerin birbaşa MHTML əmri uğurlu olsa da tətbiqin əvvəlki şərti onu işlətmirdi.

Yeni yoxlama `Page.Frame.securityOrigin` məlumatından istifadə edir. `about:blank`, `about:srcdoc` və `blob:` sənədləri yalnız brauzerin təsdiqlədiyi icazəli origin-ə aid olduqda saxlanır. Adi HTTP/HTTPS sənədləri üçün həm URL, həm də security origin uyğun gəlməlidir. Origin-i `://`/`null` olan opaque sandbox sənədləri, naməlum və kənar frame-lər avtomatik icazə almır. HTTP sorğuları üçün mövcud origin icazəsi genişləndirilməyib.

DOM snapshot icazəsi frame ID-si və sənəd URL-si ilə yoxlanır; naviqasiya zamanı köhnəlmiş frame məlumatı ilə yeni sənədə icazə verilmir. Saxlanmış DOM-da ilkin `about:`/`blob:` URL-si qorunur. Çıxarılan sənədlərin istifadə olunmayan string-ləri və sənəd indeksləri əvvəlki qaydada süzülür/remap edilir.

Auditin yekun yoxlamasında adi content-script kanalında da sandbox sızıntısı təkrarlandı: HTTP URL-i icazəli görünsə də opaque frame-in mətni inventar qeydlərinə düşürdü. Mesajlar indi brauzerin bildirdiyi `sender.origin` ilə də yoxlanır; bu origin həm icazəli, həm də sənəd URL-inin origin-i ilə eyni olmalıdır. Sınaq həmin mətnin bütün inventar qeydlərindən kənarda qaldığını da təsdiqləyir.

`Page.getFrameTree` ayrıca prosesdəki iframe-ləri (OOPIF) ana renderer siyahısına daxil etməyə bilər. MHTML onları da ehtiva etdiyindən əlavə target-lərin frame ağacları, o cümlədən toplama üçün rədd edilmiş target-lər ayrıca yoxlanır. Tree oxunmadıqda MHTML alınmır; xəta qeydə alınır. Rədd edilmiş target-lər paused vəziyyətdə saxlanmır. Cache/cookie oxunuşu üçün target seçimi də təsdiqlənmiş frame origin-inə əsaslanır.

## Yeni diaqnostika

`renderer-resource-unavailable` və ölçü həddi qeydləri `inventory.json` daxilində URL, frame ID-si, target session, resurs növü və brauzerin xəta mətni ilə saxlanır. Diagnostic yazısı itki sayğacını bir dəfə artırır. Frame rədd qeydlərində URL, security origin və səbəb saxlanır. CLI `analyze` çıxışı da bu detalları qoruyur.

`coverage.json.rendererResources` sahələri:

| Sahə | Mənası |
|---|---|
| `failedReadAttempts` | Bütün uğursuz renderer oxuma cəhdləri; təkrar snapshot cəhdləri də sayılır. |
| `detailedFailedReadAttempts` | URL-i və detalları diagnostic qeydlərində saxlanmış uğursuz cəhdlər. |
| `distinctFailedUrls` | Detallı qeydlərdə fərqli URL-lərin sayı; query variantları fərqləndirilir. |
| `failures` | URL üzrə cəhd sayı, frame/target ID-ləri və xəta mətnləri. |

Uğursuz oxuma həmin URL-in başqa üsulla və ya əvvəlki snapshot-da saxlanmadığını göstərmir. Köhnə sessiyalarda yalnız sayğac varsa, detalları geriyə dönük bərpa edilmir. Bu düzəliş source map yaratmır, istifadə olunmamış WebSocket/SSE mesajlarını və boş storage sahələrini doldurmur.

## Yoxlama və istifadə

`npm run typecheck`, `npm test` (36 test), `npm run test:browser` (5 Chromium testi), `npm audit` (0 zəiflik), `npm run zip` və `npm run verify:release` keçir. Tam audit nəticələri [AUDIT-2026-12-04.md](AUDIT-2026-12-04.md) daxilindədir.

Yeni brauzer sınağı boş, `srcdoc`, iç-içə və `blob` frame-lərin DOM və MHTML məzmununu yoxlayır; ayrıca sandbox HTTP frame və kənar OOPIF əlavə edəndən sonra MHTML-in buraxıldığını, konkret səbəb yazıldığını və DOM-a onların mətninin düşmədiyini təsdiqləyir. Unit testlər naviqasiya yarışı, unknown origin, tree oxunması xətası, diagnostic-in DB/coverage/CLI çıxışı və təkrar cəhd saylarını əhatə edir. Mövcud şəbəkə, storage, runtime və ZIP-dən oxuma testləri də keçir.

Paket: `dist/catcher-2.4.1-chrome.zip`. Unpacked build: `.output/chrome-mv3/`. Chrome-da Catcher-i yenidən yükləyib sayt tabını yeniləmək və yeni sessiya başlatmaq lazımdır. Dəyişiklik əvvəldən ixrac edilmiş ZIP-ə itmiş məlumat əlavə etmir.

Snapshot-lar naviqasiya ilə birlikdə atomik deyil; metadata oxunuşundan sonra yaranan çox qısaömürlü frame vəziyyətləri üçün tam əhatə vədi verilmir. Tam səhifə MHTML-i rədd etmək lazım gəlsə də, icazəli frame-lərin DOM-u və səhifənin ekran görüntüsü ayrıca saxlanır.
