# Repository Audit Hesabatı — 2.4.3 təkrar yoxlaması

Repository: `C:\Users\Acer\Desktop\catcher` · `https://github.com/n4hkro/catcher`

Tarix: 5 dekabr 2026, Asia/Baku. Branch: `main`. Başlanğıc commit: `f8958759cee41eab0b152eac4feeb31f8e187197`. İstifadəçinin `repository_deqiq_audit_ve_github_push.md` protokolu əsasında icra edilib. GitHub nəticəsi aşağıda ayrıca qeyd olunur.

Mühit: Windows 11 `10.0.26300`, Node `v26.13.1`, npm `11.20.0`, Python `3.15.2`, Git `2.56.0.windows.4`, gh `2.103.3`, Playwright Chromium `159.0.8154.6`. Layihə TypeScript/WXT MV3 extension, lokal IndexedDB və Node CLI-dən ibarətdir.

Əhatə: başlanğıcdakı 94 tracked fayl və yekunda 98 fayl. Bütün 63 TS/Python/HTML mənbə, test və script faylı sətir-sətir oxunub; konfiqurasiya və CI ayrıca yoxlanıb. Məqsəd, giriş/çıxış, asılılıq, risk və status hər fayl üçün [inventarda](AUDIT-INVENTORY-2026-12-05-FOLLOWUP.md) verilib. Generated JSON/lockfile, binary və vendor üçün struktur/integrity/hash yoxlamaları tətbiq edilib; bütün dependency və xarici research kodunun manual auditi iddia edilmir.

## Başlanğıc vəziyyəti və qoruma

`main` branch-i `origin/main`-i izləyirdi; hər ikisi başlanğıc commit-də idi. Origin `https://github.com/n4hkro/catcher.git`, əlavə upstream `https://github.com/orkhust/catcher.git` idi. GitHub API repo və push icazəsini təsdiqlədi; `main` qorunan branch deyildi. Upstream-ə yazı nəzərdə tutulmur.

Başlanğıcda 18 dəyişmiş fayl vardı: `INTEGRATION-RESEARCH.md`, `README.md`, `docs/RESEARCH-AND-CAPTURE.md`, `docs/verification.json`, `package.json`, `package-lock.json`, `src/capture/{debugger,document,network}.ts`, `src/core/protocol.ts`, `src/export/{har,site}.ts`, `tests/browser/{collector,frames}.test.ts`, `tests/{capture-jobs,har,network,resources}.test.ts`. İki untracked fayl `dist/catcher-2.4.3-chrome.zip` və `docs/verification-2.4.3.json` idi.

Başlanğıc status, HEAD, tracked siyahı, binary diff, index diff və həmin 20 faylın ayrıca surətləri `test-results/audit-2026-12-05-followup/baseline/` altında saxlanıldı. İstifadəçi dəyişiklikləri geri çevrilmədi. İlkin 20 fayldan 15-i byte-byte eyni saxlanıldı; yalnız README, capture giriş sənədi, iki verification JSON və cari ZIP məqsədli yeniləndi (`preservation.json`). BUG-006–BUG-010 düzəlişləri və testləri artıq iş ağacında idi; bu icrada onlar tam nəzərdən keçirildi və əvvəlki HEAD üzərində müstəqil reproduksiya edildi. Əlavə BUG-011 bu icrada tapıldı, əvvəlcə failing test ilə təsdiqləndi, sonra bir sətirlik düzəliş edildi. Mövcud 2.4.3 ZIP və verification sənədlərinin köhnə nəticələri yeni icranın nəticələri ilə yeniləndi.

## Arxitektura və dizayn qiymətləndirməsi

Background sessiya lifecycle-ını, permission-ları və mesaj marşrutunu idarə edir. Typed Valibot protokolu daxil olan mesajları yoxlayır; sender ID, tab, document və origin yoxlamaları capture sərhədidir. Permanent host permission və statik content script yoxdur. Chrome host pattern-i portu ayırmadığı üçün tətbiqin dəqiq origin müqayisəsi əlavə sərhəd yaradır. BUG-010 bu sərhədin page-controlled source etiketi ilə keçilməsini bağlayır.

`CaptureIO` capture modullarını storage/export qatından ayırır. `debugger.ts` böyük koordinator olaraq qalır; task, network, frame, resource, runtime, listener, source map və native observer modullarına bölünmə var. Əlavə parçalama gələcək baxımı asanlaşdıra bilər, lakin bu auditdə geniş lifecycle refaktoru üçün təsdiqlənmiş funksional ehtiyac tapılmadı. Düzəlişlər mövcud modul sərhədlərində saxlanıldı.

Session/events/assets üçün IndexedDB transaction və receipt mexanizmi təkrar batch-i bir dəfə qəbul edir; SHA-256 eyni məzmunu təkrarsız saxlayır. Unit testlər paralel qəbul, acknowledgement, content identity, quota davranışı, deletion və export readback-i yoxlayır. Script capture FIFO-su və backpressure, network target/request/hop əlaqəsi, redirect/ExtraInfo sırası, timeout və partial loss marker-ləri testlidir. BUG-007 asynchronous read ilə icazənin geri alınması arasındakı metadata yazısını dayandırır. Bütün brauzer snapshot-ları üçün vahid transaction zəmanəti yoxdur.

CLI daxil olan faylı type/size həddi ilə oxuyur; `realpath` əsasında containment və exclusive `wx` yazısı tətbiq edir. Traversal, absolute path, junction, mövcud çıxış, yanlış inventory və natamam legacy binary yoxlamaları keçdi. Parserlər source kodunu metadata üçün analiz edir; sayt kodunun icrası CLI müqaviləsinə daxil deyil. Host icazəsi tələb olunan declared source map GET-lərində origin/redirect/timeout yoxlamaları var. Lokal extension üçün SQL injection, server CSRF, tenant və server migration modeli tətbiq edilmir; bunlar keçmiş test kimi göstərilmir.

Session losses, typed diagnostics, coverage və request/target/document identifikatorları natamam capture-ı izah edir. Metadata rejimi də görünən mətn və storage açarlarını saxlaya bilər; deep rejimin cookie, URL, body və storage saxlaması popup/README-də açıqlanır. Screenshot görünən cross-origin məzmunu da göstərə bilər; MHTML preflight və capture atomik deyil. Export özü həssas capture məlumatıdır; default log və fixture-lər real istifadəçi məlumatı ilə doldurulmadı.

UI-də 13 native control-un adı/etiketi, Tab/Space/Enter, focus-un keçməsi, boş sessiyada disabled əməliyyatlar və xəta statusu yoxlandı. Popup 392 px, export 320/1280 px enində horizontal overflow vermədi; screenshot-lar vizual oxundu. Əsas mətnin ağ fon üzərində kontrastı 15.85:1 oldu. Screen reader, zoom, native permission dialoqu və bütün control rəngləri ayrıca ölçülməyib.

## İcra edilmiş yoxlamalar

Bütün lokal raw log, synthetic fixture və UI screenshot-ları `test-results/audit-2026-12-05-followup/` altındadır; bu qovluq ignored-dur və push edilmir. Paylaşılan nəticələr [verification-2.4.3.json](verification-2.4.3.json) və onun cari alias-ı [verification.json](verification.json) daxilindədir. Aşağıdakı log adları həmin lokal qovluğa nisbidir.

| Yoxlama / giriş və gözlənilən nəticə | İcra edilmiş komanda | Faktiki nəticə | Sübut |
| --- | --- | --- | --- |
| Təmiz dependency quraşdırılması | `npm ci` | Keçdi; 346 paket əlavə edildi | `clean-install.log` |
| Lint; xəbərdarlıq olmamalıdır | `npm run lint` | Keçdi | `final-lint.log` |
| Strict type və unused yoxlaması | `npm run typecheck`; `npx --no-install tsc --noEmit --noUnusedLocals --noUnusedParameters` | Hər ikisi keçdi | `typecheck.log`, `unused.log` |
| Python sintaksisi | `python -m py_compile scripts/audit_research.py scripts/search_github.py` | Keçdi | `python.log` |
| Unit/integration/format/storage fixture-ləri | `npm test` | 49/49, 0 fail/skip; 15.09 s | `final-unit.log` |
| Real MV3/browser capture, ZIP/HAR/WARC readback | `npm run test:browser` | Build + 5/5; 242.65 s, 0 fail/skip | `final-browser.log` |
| Registry zəiflik və dependency graph | `npm audit --json`; `npm ls --all --json` | 0 zəiflik, 0 graph problemi | `dependency-audit.json`, `dependency-tree.json` |
| Lock/JSON/tarixi binary | Bütün lock package qeydləri və tracked JSON parse; Python `zipfile` CRC/path/manifest/hash | 449 integrity/registry qeydi, 10 ilkin JSON və 7 tarixi ZIP keçdi | `structure.json` |
| Git history secret skanı | `gitleaks git --redact --no-banner --log-opts=--all --report-format=json --report-path=test-results/audit-2026-12-05-followup/secrets-history.json .` | 15 commit, 0 tapıntı | `secrets-history.log`, `secrets-history.json` |
| Cari fayllar və ZIP-lər üçün secret skanı | Tracked və 4 nəzərdə tutulan yeni faylın ayrıca surətində `gitleaks dir --redact --max-archive-depth=1` | Keçdi; 98 fayl və versioned ZIP məzmunu, 0 tapıntı | `secrets-working.log`, `secrets-working.json` |
| CLI entrypoint və təhlükəli yol fixture-ləri | `node --import tsx test-results/audit-2026-12-05-followup/cli-safety.mjs` | 13/13 yoxlama; 4 real CLI prosesi exit 0 | `cli-safety.json` |
| UI keyboard/empty/error/layout/contrast | `node test-results/audit-2026-12-05-followup/ui-smoke.mjs` | Keçdi; page error yoxdur | `ui-smoke.json`, `ui/popup.png`, `ui/export-empty.png` |
| Research metadata replay | `python scripts/audit_research.py C:\Users\Acer\Desktop\catcher-research-repos test-results/audit-2026-12-05-followup/research` | 108 repo; 273 əsas + 2367 əlaqəli modul; 108981 fayl; JSON və cədvəl eynidir | `research.log`, `structure.json` |
| Böyük HAR çıxışı | `npm run bench:export` | 128 entry, 134341606 byte, 1.33 s, 96.27 MiB/s | `performance.log` |
| ZIP build və müstəqil release gate | `npm run zip`; cari ZIP-i `dist`-ə copy; `npm run verify:release -- --update`; `npm run verify:release` | Keçdi; 11 fayl, 170302 byte, build ilə bütün byte-lar eyni | `package.log`, `release-update.log`, `release.log` |

Gitleaks `8.30.1` Windows arxivi rəsmi GitHub release asset digest-i ilə yoxlandı: SHA-256 `d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e`. Secret yoxlamalarında redaction aktiv idi. Registry auditi və pattern skanı aşkar edilməmiş bütün zəifliklərin yoxluğuna zəmanət deyil.

Benchmark sintetik Node/fake-indexeddb mühitində 1 MiB unikal body-ni 128 HTTP entry-də ixrac edir, byte/order/assertion-ları yoxlayır. Heap başlanğıcı 10166224, müşahidə edilmiş peak 61568144, GC sonrası 10623136 byte; RSS peak 213499904 byte oldu. Digər yoxlamalar paralel işləyirdi. Bu rəqəmlər disk throughput-u, browser peak RAM və ya sabit latency SLA-sı deyil.

## Reproduksiya və regression sübutu

İlkin iş ağacında `npm test` 48/48 idi. Başlanğıc HEAD kodu `git archive` ilə ignored `repro/` qovluğuna çıxarıldı və cari regression fixture-ləri ora köçürüldü; əsas iş ağacı dəyişdirilmədi. Aşağıdakı seçilmiş dəst əvvəlki kodda **7/7 fail**, cari kodda **7/7 pass** verdi:

```powershell
node --import tsx --test '--test-name-pattern=metadata HAR|origin is revoked|authorization after|shortening hostnames|native bindings require|sourceURL labels|original source filenames' tests/har.test.ts tests/network.test.ts tests/resources.test.ts tests/capture-jobs.test.ts tests/deep-additions.test.ts
```

`regression-head-unit.log` və `regression-after-unit.log` hər iki nəticəni saxlayır. Baseline build-dən sonra `node --import tsx --test --test-concurrency=1 tests/browser/collector.test.ts tests/browser/frames.test.ts` **2/2 fail** verdi: collector ilkin checkpoint-ə çatmadı, sourceURL sınağında həm script, həm CSS sentinel-i sızdı (`regression-head-build.log`, `regression-head-browser.log`). Cari tam browser dəstində hər ikisi keçir və sourceURL probe-ları `false/false`-dur.

BUG-011 ayrıca `--test-name-pattern='original source filenames'` ilə düzəlişdən əvvəl fail, sonra pass verdi (`source-path-before.log`, `source-path-after.log`). Əlaqəli `deep-additions`, `resources`, `export-safety`, `inventory` dəsti 18/18 keçdi (`related-unit.log`), sonra 49/49 unit və 5/5 browser yoxlandı.

Bu fail nəticələri bug sübutudur, keçmiş test kimi təqdim edilmir. Bundan başqa ilkin release gate köhnə `background.js` ölçüsünü aşkarladı. UI smoke helper-in ilk icrası `chrome-extension:` URL üçün `URL.origin === null` səbəbi ilə səhifəni açmadan dayandı; fixture URL-si protocol + host ilə düzəldildi və yoxlama keçdi. Bu test helper xətası məhsul bug-u sayılmır (`ui-fixture-before.log`). Son JSON bərabərlik gate-i iki verification faylının `verifiedAt` sahəsində mikro-saniyə fərqini də tutdu; eyni sübut vaxtı ilə sinxronlaşdırıldı və gate təkrar keçdi (`report-equality-before.log`). Mənbə və ZIP dəyişmədi.

## Tapıntıların xülasəsi

| ID | Ciddilik | Kateqoriya | Fayl | Status |
| --- | --- | --- | --- | --- |
| BUG-006 | Medium | Məlumat | `src/export/har.ts:87` | Düzəldildi, əvvəl/sonra regression |
| BUG-007 | Medium | Təhlükəsizlik/məxfilik | `src/capture/network.ts:295` | Düzəldildi, revoke/async regression |
| BUG-008 | Medium | Məntiq/UX | `src/capture/document.ts:61` | Düzəldildi, real collector regression |
| BUG-009 | Medium | Məlumat/portability | `src/export/site.ts:8` | Düzəldildi, host/directory regression |
| BUG-010 | High | Authorization | `src/capture/debugger.ts:288` | Düzəldildi, unit və real browser regression |
| BUG-011 | Medium | Məlumat/portability | `src/export/sources.ts:46` | Bu icrada tapıldı və düzəldildi |
| BUILD-002 | Medium | Build/CI | `dist/catcher-2.4.3-chrome.zip` | Cari mənbədən yenidən quruldu |
| DOC-002 | Low | Sənədləşmə | `README.md`, verification sənədləri | Çatışmayan hesabatlar və köhnə nəticələr tamamlandı |

## Ətraflı tapıntılar

### BUG-006 — terminal network qeydi əvvəlki metadata-nı itirirdi

Ciddilik/kateqoriya: Medium, məlumat. Fayl: `src/export/har.ts:87`.

Problem və təsir: metadata-only HAR ixracında `complete` və `error` qeydlərinin null MIME/size/status sahələri əvvəlki response-header məlumatını əvəz edirdi; saxlanmış cavabın tipi və ölçüsü çıxışda boş/naməlum görünürdü.

Reproduksiya: eyni request üçün request, `application/json`/status 200/size 42 header-i, sonra null MIME/size-li complete qeydi yazıb HAR ixrac et; size 0 və error variantını da təkrarla. Gözlənilən: əvvəl müşahidə olunan hər sahə saxlanır. Faktiki baseline: MIME boş və ölçü -1; error halında status da itə bilir.

Kök səbəb: bütün cavab sahələri bir son event-dən götürülürdü. Düzəliş: hər sahə üçün son qeyri-null müşahidəni seçmək. Sübut/doğrulama: `tests/har.test.ts` yeni testinin əvvəl fail, sonra pass nəticəsi və tam unit suite. Qalan risk: əvvəl heç müşahidə olunmamış metadata yaradılmır; keçmiş ixrac faylları avtomatik dəyişmir.

### BUG-007 — revoke-dan sonra stream/HTTP metadata yazılması

Ciddilik/kateqoriya: Medium, təhlükəsizlik/məxfilik. Fayl: `src/capture/network.ts:295`, `:470`, `:515`.

Problem və təsir: icazə əvvəl verilib sonradan geri alındıqda aktiv SSE/WS metadata-sı, yaxud gözləyən HTTP body əməliyyatından sonra exchange qeydi yazıla bilirdi. Raw URL və message ID kimi məlumatlar artıq icazəsiz origin üçün qeyd edilirdi.

Reproduksiya: stream/request yarat, `allows` nəticəsini false et, message/error/close göndər; HTTP variantında body promise-i açıq saxla, icazəni geri al, promise-i tamamla. Gözlənilən: əlavə stream/HTTP qeyd və icazəsiz body save cəhdi yoxdur. Faktiki baseline: regression assertion-ları yazı aşkar edir.

Kök səbəb: ilkin icazə qərarı son asynchronous sərhəddə kifayət sayılırdı. Düzəliş: canlı event əvvəlində və save/body await-dən sonra `allows` yenidən yoxlanır. Sübut/doğrulama: `tests/network.test.ts` iki regression əvvəl fail, cari kodda pass; tam unit/browser dəstləri keçir. Qalan risk: əvvəl qanuni saxlanmış məlumat revoke ilə silinmir; bütün capture subsystem-ləri üçün atomic revoke transaction iddiası verilmir.

### BUG-008 — prototip adlı DOM elementləri collector-u dayandırırdı

Ciddilik/kateqoriya: Medium, məntiq/UX. Fayl: `src/capture/document.ts:61`, `:183`.

Problem və təsir: `<constructor>` kimi HTML və `constructor`, `toString`, `__proto__` adlı SVG elementlərində object prototype lookup rol/surface məlumatını pozurdu. İlkin DOM scan exception ilə dayana, checkpoint və sonrakı typed müşahidələr çatmaya bilərdi.

Reproduksiya: ilkin HTML-ə `<constructor>proto-initial</constructor>` qoy, sonra həmin prototip adları ilə canlı HTML/SVG node-ları əlavə et. Gözlənilən: normal node qeydləri və checkpoint, yanlış rol yoxdur. Faktiki baseline: collector testində checkpoint gözləntisi timeout verir.

Kök səbəb: `getRole()` nəticəsinin string olması runtime-da yoxlanmır, area dictionary-si inherited property qaytara bilirdi. Düzəliş: string guard və `Object.hasOwn`. Sübut/doğrulama: built content-script browser regression-u baseline-da fail, cari 5/5 dəstdə pass. Qalan risk: DOM/node/time hədləri əvvəlki kimi böyük səhifədə partial capture yarada bilər.

### BUG-009 — qısaldılmış site qovluğu yenidən nöqtə/boşluqla bitirdi

Ciddilik/kateqoriya: Medium, məlumat/portability. Fayl: `src/export/site.ts:8`.

Reproduksiya: 31 simvol + nöqtə ilə başlayan uzun host və 15 simvol + nöqtə/boşluq + suffix olan directory-ni ixrac et. Gözlənilən: hər komponent Windows-da açılan portable addır. Faktiki baseline: 32/16 simvolda kəsmə nöqtəni/boşluğu son simvol edirdi; ZIP çıxarılarkən ad dəyişməsi və ya xəta mümkündür.

Kök səbəb: sanitization-dan sonra ayrıca `slice` tətbiq edilirdi. Düzəliş: component helper həddi qəbul edir və kəsmədən sonra son nöqtə/boşluğu təmizləyir; reserved-device guard saxlanır. Sübut/doğrulama: `tests/resources.test.ts` boundary regression-u əvvəl fail, sonra pass; browser ZIP readback keçir. Qalan risk: tam path uzunluğu istifadəçinin seçdiyi extraction kökündən də asılıdır; tam original URL manifestdə saxlanır.

### BUG-010 — sourceURL və stale frame URL origin icazəsini əvəz edirdi

Ciddilik/kateqoriya: High, authorization. Fayl: `src/capture/debugger.ts:235`, `:288`, `:306`, `:450`.

Problem və təsir: saytın seçdiyi `//# sourceURL=` və CSS etiketi həqiqi browser execution context origin-i əvəzinə yoxlanırdı. Capture olunan tab icazəsiz origin-ə keçəndə icazəli origin adı ilə etiketlənmiş script/CSS mənbə mətni arxivə daxil ola bilirdi. Native binding-də də köhnə icazəli frame URL-si excluded/opaque context-i keçirə bilirdi.

Reproduksiya: `127.0.0.1` origin-i üçün sessiya başlat, eyni serverin icazəsiz `localhost` origin-inə keç; inline JS/CSS-də `127.0.0.1/pretend.js` və `.css` sourceURL etiketləri qoy; stop və asset readback et. Gözlənilən: foreign sentinel-lər yoxdur. Faktiki baseline: script və stylesheet probe-ları hər ikisi true. Unit fixture excluded/opaque/missing context ilə source read və native save çağırışlarını da aşkarlayır.

Kök səbəb: page-controlled source etiketi provenance kimi qəbul edilirdi; Runtime context məlumatı CSS/Debugger replay-dən gec aktivləşirdi. Düzəliş: Runtime əvvəl enable edilir; script/CSS üçün browser context tələb olunur, context origin-i queue əvvəlində və asynchronous oxumadan sonra yenidən yoxlanır. Native binding də context origin-inə bağlıdır.

Sübut/doğrulama: `tests/capture-jobs.test.ts` iki regression-da icazəli control saxlanır, excluded/opaque/unknown context rədd edilir. `tests/browser/frames.test.ts` real naviqasiya baseline-da fail, cari build-də probe false/false verir. Qalan risk: browser context mövcud olmadıqda mənbə ehtiyatla buraxılır; bu tam capture zəmanəti deyil. Screenshot və MHTML-in ayrıca platforma sərhədləri qalır.

### BUG-011 — original source faylının son nöqtəsi kəsmədən sonra yaranırdı

Ciddilik/kateqoriya: Medium, məlumat/portability. Fayl: `src/export/sources.ts:46`.

Reproduksiya: source map `sources` üçün 63 `a` + `.tail.ts`, 64 nöqtə + `tail.ts`, `../CON.ts` istifadə et və embedded content çıxar. Gözlənilən: unikal, relative, reserved-device olmayan, nöqtə/boşluqla bitməyən komponentlər. Faktiki: ilk ad kəsiləndən sonra nöqtə ilə bitirdi.

Kök səbəb: trailing-dot təmizliyi 64 simvol kəsməsindən əvvəl idi. Düzəliş: əməliyyat sırası dəyişdirildi; fallback `source.txt` və indeks/hash prefix saxlanır. Sübut/doğrulama: bu icrada əlavə olunan `tests/deep-additions.test.ts:150` regression-u fix-dən əvvəl fail, sonra pass; 18 əlaqəli və 49 ümumi unit, 5 browser testi keçir. Qalan risk: metadata-dakı original source adı dəyişmir; əvvəl ixrac olunmuş ZIP-lər yenidən qurulmalıdır.

### BUILD-002 — iş ağacındakı 2.4.3 ZIP köhnə idi

Ciddilik/kateqoriya: Medium, Build/CI. İlkin `npm run verify:release` `Entry size differs: background.js 98675 !== 98972` ilə dayandı. Bu paketdə bəzi cari source fix-lərinin olmamasını göstərir. Gözlənilən build və dist-in eyni olmasıdır. Mövcud ZIP əvvəl backup edildi, sonra `npm run zip`, copy və verifier update/read-only yoxlaması ilə bərpa olundu. İndi bütün 11 faylın byte/CRC/manifest/hash-i uyğundur. Test suite-i verifier avtomatik işə salmır; ayrıca test nəticələri yuxarıdadır.

### DOC-002 — çatışmayan audit linkləri və köhnə test rəqəmləri

Ciddilik/kateqoriya: Low, sənədləşmə. README mövcud olmayan follow-up hesabatına/inventarına yönəldirdi; ilkin verification 46 unit göstərirdi, ilkin mənbə artıq 48 testə malik idi. Gözlənilən canlı mənbə, paket və sübutun uyğunluğudur. Yeni hesabat və 98 fayllıq inventar yaradıldı; verification bu icranın 49/5 nəticələri ilə yeniləndi. 2.4.1 tarixi araşdırma rəqəmləri cari nəticədən açıq ayrıldı. Yerli link və JSON yoxlaması yekun gate-ə daxildir.

## Paket, uyğunluq və rollback

Cari paket [catcher-2.4.3-chrome.zip](../dist/catcher-2.4.3-chrome.zip): 170302 byte, 11 fayl. SHA-256 `3e7f105c30df0c05e5815a258a8552049c5d69f58149798aa1baf175a518cd6c`. 69 build/source/test input faylının raw-byte fingerprint-i `0417dba4df27c61520356e3f4ccf134ebe6e4f012d2ac1a7ae57629f28196283`-dür. Git CRLF çevrilməsi bu mənbə izini dəyişə bilər; paket hash-i ayrıca sabit artefakt sübutudur.

Public command/API, CATCHER formatı və IndexedDB sxemi 1 saxlanır; migration yoxdur. Davranış fərqləri düzgün HAR metadata-sı, daha sərt origin yoxlaması, davam edən DOM capture və portable ixrac adlarıdır. 2.4.0–2.4.2 və əvvəlki tarixi ZIP-lər qorunub. Rollback üçün aktiv sessiyanı dayandırmaq, lazım olan export-u saxlamaq və əvvəlki extension paketini yükləmək mümkündür; köhnə paket məlum düzəldilmiş problemləri də geri gətirir. Production deploy və Chrome Web Store nəşri aparılmır; GitHub push yalnız mənbə/sənəd/versioned ZIP buraxılışıdır.

## Qalan risklər və icra edilməyən yoxlamalar

- Minimum Chrome 125, Firefox/Safari, real WebGPU hardware, live DevTools capture və istifadəçi profili yoxlanılmayıb. Chromium synthetic fixture nəticələri digər platformalar üçün zəmanət deyil.
- CDP `getProperties`, DOMSnapshot və listener cavabları tətbiq hədlərindən əvvəl yaddaş ayıra bilər. Bütün metadata, bir WS entry-sinin mesajları, convenience `har()` və file-picker fallback böyük çıxışda RAM tələb edir. Browser disk-quota exhaustion və uzun maksimum-event stress aparılmayıb.
- IDB/cache/OPFS/frame snapshot-ları və naviqasiya bir atomik əməliyyat deyil. Browser API xətaları, excluded origin, partial OPFS/runtime, unfinished request və unavailable ExtraInfo losses/coverage-də açıq qalır. Bu marker-lər testin gizli uğursuzluğu deyil, yoxlanan partial davranışdır.
- Oxlint/TypeScript/unused yoxlamaları və manual trust-boundary review var; ayrıca Semgrep/CodeQL taint-engine skanı yoxdur. Repo formatter script-i, server DB migration-ı, backend/tenant və production deployment olmadığı üçün həmin kateqoriyalara passed yazılmayıb.
- `npm ci` lodash.isequal deprecation və cbor-extract/esbuild install-script allowScripts xəbərdarlıqları verdi. Qlobal script icazə siyasəti dəyişdirilmədi; build, parser və browser testləri keçdi.
- Research-in 108 checkout-u üçün metadata/2640 hash replay edildi; onların bütün mənbələri, dependency-ləri, testləri və cari GitHub search sıralaması yenidən audit edilmədi. Tarixi sənədlərin məhdud əhatə izahı saxlanır.
- GitHub Actions keçdi, lakin mövcud `actions/checkout@v4`, `setup-node@v4`, `upload-artifact@v4` üçün Node 20 deprecation/Node 24-ə məcburi keçid və action daxilində `punycode`/`url.parse()` xəbərdarlıqları verdi. Bunlar cari build xətası deyil; Actions versiyalarının ayrıca yenilənməsi texniki borc olaraq qalır.
- Screen reader, zoom və bütün UI vəziyyətlərinin kontrastı yoxlanılmayıb. Native file picker və permission dialoqları proqramatik təsdiq fixture-ləri ilə əvəz edilən axınlarda ayrıca end-to-end yoxlanmış sayılmır.

## GitHub nəticəsi

Remote: `origin` → `https://github.com/n4hkro/catcher.git`. Branch: `main` → `origin/main`.

Mənbə və 2.4.3 paket commit-i: [`9713a448906ced7a3962ae0b96b0e92ffa11282b`](https://github.com/n4hkro/catcher/commit/9713a448906ced7a3962ae0b96b0e92ffa11282b), `Fix capture origin checks and export fidelity for 2.4.3`. 24 məqsədli fayl dəyişib. `git push --dry-run origin main` və `git push origin main` uğurlu oldu; `git ls-remote --heads origin main` və GitHub commit API-si həmin SHA-nı təsdiqlədi. Push-dan sonra iş ağacı təmiz idi.

[GitHub Actions — Verify extension #47530605827](https://github.com/n4hkro/catcher/actions/runs/47530605827) **success** ilə tamamlandı. Ubuntu hosted runner, Node `v24.22.3`, npm `11.19.1`, Chromium `159.0.8154.6`: təmiz install, lint, type-check, 49/49 unit, dependency audit, 5/5 browser, ZIP build və `catcher-chrome` artifact upload keçdi. Lokal sübutlar `push-source.log`, `github-source-run.json`, `github-source-ci.log`, `github-source-artifacts.json` daxilindədir.

Bu push/CI nəticəsini saxlayan sonrakı commit yalnız audit, inventar və verification sənədlərini tamamlayır; test edilmiş mənbə fingerprint-i və ZIP dəyişmir. Force push, history rewrite və production deploy edilmədi.

## Yekun checkout üzrə təkrar yoxlama

5 dekabr 2026, 18:41 Asia/Baku-da protokolun son gate-ləri hazırkı `0ac696948072444204cf914d51de43ea7221771f` checkout-unda yenidən icra edildi. Bu commit `9713a448906ced7a3962ae0b96b0e92ffa11282b` mənbə commitindən yalnız audit/inventar/verification sənədlərində fərqlənir; `src`, `cli`, `tests`, `scripts`, workflow, dependency lock və release ZIP dəyişməyib. Başlanğıc iş ağacı təmiz idi.

| Yoxlama | Nəticə |
| --- | --- |
| `npm run lint` | Keçdi, warning yoxdur |
| `npm run typecheck` | Keçdi |
| `npm test` | 49/49 keçdi, 0 fail/skip |
| `npm audit --audit-level=high` | 0 zəiflik |
| `npm ls --all --json` | Keçdi, dependency tree problemi yoxdur |
| `npm run test:browser` | Build və Chromium 5/5 keçdi |
| `npm run zip` | Keçdi; 170302 byte paket yarandı |
| `npm run verify:release` | Keçdi; 11 fayl, CRC/manifest/build bytes/version/source fingerprint uyğundur |
| Gitleaks tarixçə və 98 tracked fayl | Hər iki skan keçdi, 0 tapıntı |
| `git diff --check`, branch və remote | Keçdi; yoxlama zamanı diff yox idi, `main` `origin/main` ilə eyni SHA-da idi |

Yenidən yoxlamada yeni bug tapılmadı; kod və release artefaktına əlavə düzəliş lazım olmadı. GitHub Actions-ın cari checkout commit-i üçün son run-ı [#47531012640](https://github.com/n4hkro/catcher/actions/runs/47531012640) success ilə tamamlanıb; 12 addımın hamısı uğurludur. Bu təkrar yoxlamanın secret scan JSON/log-ları lokal, ignored `test-results/audit-2026-12-05-revalidation/` qovluğunda saxlanır. Bu hesabat yeniləməsindən sonra push yalnız sənəd commit-i olacaq; yeni source/ZIP dəyişikliyi yoxdur.

## Son yoxlama siyahısı

- [x] Başlanğıc vəziyyəti və əvvəlcədən mövcud dəyişikliklər qorundu.
- [x] Bütün tracked fayllar inventarlaşdırıldı; mənbə və riskli yollar oxundu.
- [x] Arxitektura, origin/permission, privacy, path, storage və observability qiymətləndirildi.
- [x] Altı funksional bug üçün əvvəl/sonra sübut və regression var.
- [x] Lint, type, unused, Python, unit, browser, CLI və uyğun performans yoxlamaları keçdi.
- [x] Dependency audit, history secret scan, lockfile və research replay tamamlandı.
- [x] Paket yenidən quruldu; CRC/manifest/byte/source fingerprint yoxlandı.
- [x] Test edilməyən hissələr, uyğunluq və rollback yazıldı.
- [x] Yekun iş ağacı secret/link/diff gate-i tamamlandı; 52 yerli keçid işləyir.
- [x] Commit, GitHub push/remote və test olunmuş mənbənin GitHub Actions nəticəsi təsdiqləndi.
