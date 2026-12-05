# Repository Audit Hesabatı — Catcher 2.4.7

## Başlanğıc vəziyyəti və əhatə

- Repository: `C:/Users/Acer/Desktop/catcher`; audit protokolu `repository_deqiq_audit_ve_github_push.md`.
- Audit: 6 dekabr 2026, başlanğıc 00:23:16 Asia/Baku (UTC+04); nəticə qeydi `2026-12-05T20:48:22.320671+00:00`.
- Branch: `main`; başlanğıc commit `9d8d3f1607ebba868b5264594ac2e64eb85bc60e`; `origin/main` ilə eyni idi. `origin` = `n4hkro/catcher`; `upstream` = `orkhust/catcher`, push hədəfi deyil.
- Tracked/index dəyişiklik yox idi. 11 untracked unpacked 2.4.4 faylının ilkin SHA-256-ları saxlandı; hər biri dəyişmədən qorunur və commit-ə daxil edilmir. 11 tarixi release ZIP-i dəyişmir.
- Mühit: Windows `Microsoft Windows NT 10.0.26300.0`, PowerShell 7.7.0, Node v26.13.1, npm 11.20.0, Python 3.15.2, git version 2.56.0.windows.4; WXT 0.21.5, TypeScript 7.0.2, Oxlint 1.96.0, Playwright 1.65.1, Chromium 159.0.8154.6.
- İlkin 110 və 5 yeni fayl: [115 sətrlik tam inventar](AUDIT-INVENTORY-2.4.7.md). Bütün 64 TS/Python/HTML tətbiq/test/helper faylı tam sətir-sətir oxundu (ilkin 63 + yeni WARC test faylı). Konfiqurasiya və CI ayrıca yoxlandı. İlkin path/byte/line/SHA-256 inventarı, diff və untracked hash-lər log qovluğundadır.
- JSON/lock tam parse, 449 registry/SHA-512 qeydi, tarixi ZIP CRC/yol/manifest və 13 notice paket versiyası yoxlandı. Tarixi Markdown konteksti/başlıqları/məhdudiyyətləri/yerli keçidləri ayrıca yoxlandı. Generated research metadata, dependency və 108 xarici checkout-un bütün mənbələri bu dəfə audit edilmiş sayılmır.
- Sübut qovluğu: `C:\Users\Acer\AppData\Local\Temp\catcher-audit-20261206-0023`. Komanda, nəticə, mənbə və log hash-ləri [verification-2.4.7.json](verification-2.4.7.json) daxilindədir. Əvvəlki audit nəticələri cari sınaqların əvəzi kimi istifadə edilməyib.

## Arxitektura, təhlükəsizlik və istifadə axınları

Girişlər popup/export/DevTools, tab content collector və Chrome background hadisələridir. Admin mesajları extension sender ID/URL-si ilə, content mesajları tab/sessiya/browser origin-i ilə doğrulanır; Valibot sərt ölçü/tip sərhədləri verir. Port/origin qaydaları, opaque/foreign frame və stale navigation metadata ayrıca sınaqlardan keçir. Source map-lər yalnız bəyan olunmuş, icazəli origin-lərdən bounded GET ilə oxunur; redirect/error/timeout boşluqları yazılır. Sayt kodu offline parserlərdə icra edilmir; CLI canonical path/symlink sərhədi, output boşluğu və exclusive yazı ilə yoxlanır. SQL, server tenant/auth sistemi və production backend yoxdur; bu kateqoriyalar tətbiq olunmur.

Background bir aktiv sessiyanı və admin növbəsini idarə edir. Stop zamanı producer/queued capture işləri drain olunur; IDB v1 transaction-ları session/event/receipt yazılarını atomik saxlayır. Producer+sequence receipt-ləri retry/idempotency, SHA-256 isə body təkrarsızlığı üçündür. Yeni DB migration yoxdur. Event/assets limiti, queue backpressure, stream prefix, revoke, detach və qismən failure halları unit və real Chromium testlərində yoxlandı. WARC səhvi content identity-ni URL və istiqamət identity-si ilə qarışdırmaqdan yaranmışdı; düzəliş yalnız ixrac qatındadır.

`debugger.ts` və `background.ts` geniş orchestration məsuliyyəti daşıyır; hazırkı ayrılmış capture/storage/export modulları və test sərhədləri saxlandı. Məqsədsiz refaktor edilmədi. HAR/WARC axınlıdır, lakin metadata indeksləri hadisə sayına görə böyüyür. Stop/loss/coverage qeydləri request/target/frame ilə araşdırmaya imkan verir; SaaS metrics/tracing servisi yoxdur. Snapshot və navigation atomik deyil. Runtime descriptor oxunuşu getter işə salmamağa yönəlib, lakin CDP böyük nəticəni qaytarmadan əvvəl tətbiq büdcəsi onu məhdudlaşdıra bilməz.

Məxfilik popup və README-də açıqlanır: metadata belə şəxsi mətn/açarlar, dərin rejim isə cookie/body/form/storage saxlaya bilər. Audit yalnız sintetik fixture və disposable Chromium profilləri işlətdi. Secret-lər və real capture məlumatı commit edilmir. Minimum-permission manifest, optional origin icazələri, session/tab ayrılması və origin revoke testləri saxlandı. CSP-də runtime WARC hash asılılığına görə `wasm-unsafe-eval` var; yeni icazə əlavə edilmədi.

Popup boş sessiyada yeddi uyğun düyməni disabled göstərir; input label-ləri, checkbox Space/Tab idarəsi, görünən fokus, 392/480px overflow yoxlamaları keçdi. 392px screenshot vizual yoxlandı: disclosure və idarəetmələr oxunur, kəsilmir. Olmayan export sessiyası error status və disabled save göstərir. Native icazə/file picker, screen reader və tam accessibility audit ayrıca icra edilməyib.

## İcra edilmiş yoxlamalar

Başlanğıc 2.4.6 release verifier/lint/typecheck/build, 60/60 unit və 5/5 browser testi keçdi; dependency zəifliyi 0 idi. Bu, yeni tapıntıları əvvəlki testlərin tutmadığını göstərir. Yeni testlər source düzəlişindən əvvəl işə salındı: **0 pass / 5 fail**. Düzəlişdən sonra **5/5**, sonra əlaqəli HAR/WARC/network/inventory dəsti **21/21**, təmiz install-dan sonra **64/64** unit və **5/5** real browser keçdi. Skip/cancel 0-dır; dörd yeni test əlavə edildi, mövcud cached-304 testinə iki assertion əlavə olundu.

| Komanda | Faktiki nəticə | Sübut |
| --- | --- | --- |
| `npm ci` | Exit 0; 39.691 s | `clean-install.log` |
| `npm run lint` | Exit 0; 1.265 s | `final-lint.log` |
| `npm run typecheck` | Exit 0; 7.503 s | `final-typecheck.log` |
| `npm test` | Exit 0; 39.215 s | `final-unit.log` |
| `npm audit --json` | Exit 0; 29.984 s | `final-dependencies.log` |
| `npm ls --all --json` | Exit 0; 22.735 s | `dependency-tree.log` |
| `npm run test:browser` | Exit 0; 455.045 s | `final-browser.log` |
| `npm run bench:export` | Exit 0; 3.747 s | `final-benchmark.log` |
| `npm run zip` | Exit 0; 13.135 s | `final-zip.log` |
| Hədəf `node --import tsx --test --test-name-pattern=...` | əvvəl exit 1 / 5 fail; sonra exit 0 / 5 pass | `regression-export-before.log`, `regression-export-after.log`; tam komanda verification JSON-da |
| Beş əlaqəli test faylı | 21/21, 0 skip | `regression-export-related.log` |
| `python auxiliary.py` (lokal audit helper) | 14 ilkin JSON, 11 tarixi ZIP, 449 lock integrity, 13 notice versiyası; 2 Python compile + 4 search contract + 3 research helper case | `auxiliary.json/log/py` |
| `node test-results/audit-20261206-0023/smoke.mjs` | 8 CLI case + UI label/keyboard/focus/layout/error assertions | `smoke.json/log`, `popup-smoke.png` |
| Gitleaks 8.30.1 `git . --redact --report-format json` | 24 commit, 0 finding, exit 0 | `gitleaks-history.json/log` |
| Gitleaks `dir secret-snapshot --redact --max-archive-depth 1` | source snapshot + ZIP, 0 finding, exit 0 | `gitleaks-snapshot.json/log` |
| `python -m bandit -r scripts -f json` | **Exit 1**, 2 low + 1 medium, 0 high; aşağıda triage | `bandit.json/log`, `security-summary.json` |
| `git diff --check` | whitespace error yoxdur; ayrıca formatter konfiqurasiyası yoxdur | final diff/structure log |
| `npm run verify:release`; `python final_check.py`; final Gitleaks dir | hamısı exit 0; 115 inventar sətri, 15 JSON, 70 yerli keçid, 12 ZIP, 0 secret finding | `release-verify.log`, `structure-final.json/log` |

Fixture-lər fake-indexeddb, local HTTP/WS server, disposable real MV3 Chromium və offline format nümunələridir. Browser dəsti collector transient/shadow/template semantikası, tab/origin isolation, real API/binary/redirect/storage/worker/live streams, inherited/opaque frame, runtime/blob/GLSL/header/ZIP readback axınlarını əhatə edir. Testlərdə gözlənilən CDP/size/origin gap diaqnostikası capture itkilərini açıq saxlayır; bunlar suite failure deyil.

## Tapıntıların xülasəsi

| ID | Ciddilik | Kateqoriya | Fayl | Status |
| --- | --- | --- | --- | --- |
| BUG-017 | Medium | Məlumat/API ixracı | `src/export/har.ts` | Düzəldildi, red/green |
| BUG-018 | High | Məlumat itkisi / ixrac | `src/export/warc.ts` | Düzəldildi, 3 red/green |
| DOC-003 | Low | Sənədləşmə | `docs/RESEARCH-AND-CAPTURE.md` | Cari pointer-lər düzəldildi |

### BUG-017 — HAR cache müqaviləsi və müşahidə itkisi

- **Fayl/sətir:** `src/export/har.ts:140` (metadata), `:283` (CDP). Testlər: `tests/har.test.ts:262`, `tests/export-safety.test.ts:104`.
- **Problem/təsir:** metadata HAR `cache.beforeRequest`-ə true/false yazırdı; bu cache-entry obyekti üçün nəzərdə tutulmuş sahədir. Sərt oxuyucu bunu qəbul etməyə bilər; CDP HAR-da isə müşahidə olunmuş cache hit ayrıca saxlanmırdı. Unknown müşahidə false ilə qarışırdı.
- **Reproduksiya:** üç metadata GET üçün `fromCache=true,false,null` yaz, `har` və `harStream` çıxar. Cached wire-304 body üçün mövcud regression-a cache müşahidəsi assertion-u əlavə et.
- **Gözlənilən/faktiki:** cache entry metadata-sı yoxdursa `cache={}`, `_rawCapture.fromCache` müşahidə üçlüyü və deep=true qalmalıdır. Əvvəl boolean `beforeRequest` və deep `undefined` idi; iki hədəf test fail verdi.
- **Kök səbəb:** browser cache-hit bayrağı HAR cache-entry strukturuna səhv yerləşdirilmiş, deep representation-da ixrac edilməmişdi.
- **Düzəliş:** standart cache obyekti boş saxlanır; son məlum metadata müşahidəsi və deep CDP bayrağı `_rawCapture.fromCache` ilə verilir. Naməlum metadata null qalır. Cached 304 başlıq/charset birləşməsi dəyişmir.
- **Doğrulama:** hər iki serializer, üç müşahidə vəziyyəti, deep cached-304; 5 hədəf, 21 əlaqəli, 64 unit və 5 browser testi keçdi. Chromium DevTools-un primary `models/har/Log.ts` tətbiqində də boş cache və ayrıca vendor cache məlumatı mövcuddur (6 dekabr baxışı); bu müqayisə tam HAR schema sertifikasiyası deyil.
- **Uyğunluq/qalan risk:** düzəldilən standart sahənin əvvəlki yanlış boolean formasına bağlanmış xüsusi consumer `_rawCapture.fromCache`-ə keçməlidir. Mesaj API-si, inventory və DB sxemi dəyişmir; cache entry timestamps/ETag metadata-sı uydurulmur.

### BUG-018 — WARC eyni hash-li fərqli representation-ları buraxırdı

- **Fayl/sətir:** `src/export/warc.ts:28`, `:151`; yeni `tests/warc.test.ts`.
- **Problem/təsir:** HTTP body-lər üçün yalnız content hash-dən ibarət `captured` set sonrakı asset representation-larını çıxarırdı. Eyni byte-lara malik başqa URL və ya request/response istiqaməti WARC-dan itirdi. Status null olduqda yazılmamış response body də captured sayılırdı. WARC yeganə istifadə olunan ixrac olarsa saxlanmış resursun URL/istiqamət əlaqəsi itir; yüksək ciddilik bu məlumat itkisinə görədir. Inventory/asset DB-də byte-lar silinmirdi.
- **Reproduksiya:** (1) `/first` üçün HTTP response body yaz, eyni hash-li `/orphan` asset-i event büdcəsinin son slotunda saxla, ardınca gələn HTTP hadisəsini limitə görə itir; (2) eyni URL/hash üçün orphan request və yazılmış response yarat; (3) response asset/hash olan, statusu null HTTP hadisəsi yarat. Event-limit sərhədi fixture-də session counter ilə qurulur; 100 min hadisəlik soak deyil.
- **Gözlənilən/faktiki:** müvafiq resource record-u və `same` byte-ları qalmalıdır. Əvvəl hər üç ssenaridə resource çatışmırdı; parserlə gözlənilən record növləri/URL/body assertion-ları fail verdi.
- **Kök səbəb:** byte identity representation identity-ni əvəz etmişdi; response hash-i response serialization şərtindən kənarda captured set-ə əlavə edilirdi.
- **Düzəliş:** captured key JSON tuple `[hash, exact URL, request/response]` oldu. Key yalnız mövcud body həqiqətən serializasiya edildikdən sonra əlavə edilir; response üçün status şərtinin daxilindədir. Uyğun HTTP record-u olan eyni representation əvvəlki kimi təkrarlanmır.
- **Doğrulama:** üç WARC parser regression-u əvvəl fail, sonra pass; mövcud `network.test.ts` HTTP round-trip/no-extra-resource davranışı və tam suite keçdi. Body hash, URL, record növü və çıxan byte-lar yoxlandı.
- **Uyğunluq/qalan risk:** yeni WARC bəzi hallarda düzgün olaraq əlavə resource record-u verir. IDB/mesaj formatı dəyişmir. Artıq toplanmamış HTTP metadata-sı bərpa olunmur; mövcud inventory və loss sayğacı saxlanır. Metadata index-i representation sayı ilə böyüyür; maksimal URL/quota stress testi aparılmadı.

### DOC-003 — cari buraxılışa aid köhnə pointer-lər

`docs/RESEARCH-AND-CAPTURE.md:3,100` başlanğıc package 2.4.6 olduğu halda cari versiyanı 2.4.5 və əvvəlki auditi göstərirdi. Cari pointer-lər README/2.4.7 auditinə bağlandı; 2.4.1 araşdırma nəticələri və 36-test tarixi qeydi dəyişmir. README paket/komanda/link və yeni ixrac davranışını izah edir. Diff oxunuşu və bütün local link/version assertion-ları ilə yoxlanır; bu sənəd düzəlişi üçün saxta unit test nəticəsi yazılmır.

## Təhlükəsizlik skanları və təsdiqlənməmiş risklər

`npm audit --json` 449 dependency üçün 0 zəiflik qaytardı; bu məlum advisory nəticəsidir, asılılıq kodunun tam təhlükəsizlik sübutu deyil. Gitleaks binary SHA-256 əvvəlki qeyd ilə tutuşdurulub, redaction aktivdir; tarix və source/ZIP surətində finding yoxdur. Commit öncəsi yekun snapshot da yoxlandı: archive depth 1, 0 finding, exit 0.

Bandit-in **B404/B603** siqnalları `scripts/audit_research.py:12,130`-dadır: subprocess import və fixed git/rg argument list; shell istifadə edilmir, research repo kodu işə salınmır. Trusted PATH/local checkout mühiti fərziyyədir. **B310** `scripts/search_github.py:68` üçün ilkin URL fixed HTTPS `api.github.com`, query URL-encoded və timeout 40s-dir; local success/invalid JSON/exception contract yoxlamaları keçdi. Standart TLS və urllib redirect trust qalır. Rule suppression əlavə olunmadı və exit 1 gizlədilmədi. Bu çağırış müqavilələri altında təsdiqlənmiş exploit göstərilmədi.

Statik oxunuşda böyük CDP payload, hostile format parser CPU/RAM, source-map/deep capture metadata yaddaşı və native dialog axınlarının qalan riskləri qeyd edildi; reproduksiya edilməyən fərziyyələr ayrıca yeni bug elan edilmədi. TypeScript üçün tam taint scanner işə salınmadı; strict compiler/Oxlint, manual sink/auth baxışı və davranış testləri istifadə olundu. Konfiqurasiya rotation/server deployment bu lokal extension-a tətbiq edilmir. Uzaq CI-də action Node runtime maintenance warning-i var; aşağıdakı GitHub bölməsində qeydə alınıb.

## Performans, paket və geriyə uyğunluq

HAR benchmark: 128 × 1 MiB eyni body, 1 MiB fərqli storage, **134,343,910 byte** ixrac; hər body və zaman sırası yoxlandı. Müddət **1295.11 ms**, sürət **98.93 MiB/s**. Sampled heap əvvəl **10,149,216**, peak **60,626,712**, GC sonrası **10,627,024 byte**; RSS peak **206,721,024 byte**. Bu lokal Node/fake-indexeddb ölçməsidir, real browser maksimum yaddaşı və disk throughput SLA-sı deyil. Başqa yük altında ölçmə əvvəlki hesabatla birbaşa müqayisə edilmir.

Yeni paket `dist/catcher-2.4.7-chrome.zip`; package/lock/protocol/manifest birlikdə 2.4.7. Fresh `.output` ZIP-i dist-ə kopyalandı; release verifier CRC, bütün 11 entry byte-ları, manifest və 70 code/test/config input fingerprint-ini təsdiqlədi. Paket 170371 byte, SHA-256 `4addb93cf00adc35298386e01370fc533d9c1849a145c6312c14f2c77fc03365`; source fingerprint `88df6969e379643e4ee9d35b311f6a0e1de16e72c835519e0bf8cb2d248baf08`. Tarixi 11 ZIP saxlanır. Dependency dəyişmir, DB migration yoxdur, permission genişlənmir. Köhnə stored session yeni versiyada təkrar ixrac oluna bilər; artıq endirilmiş səhv WARC/HAR avtomatik düzəlmir.

Rollback: işləyən sessiyanı dayandır, əvvəlki 2.4.6 unpacked paketini yüklə və səhifəni yenilə; DB sxemi eyni qalır. Bu əvvəlki ixrac xətalarını geri qaytarır. Git rollback üçün yeni revert commit üstün tutulur; force push/history rewrite/production deployment edilmədi. Hash xam source byte-larından hesablanır, checkout line-ending fərqi source fingerprint-i dəyişə bilər; ZIP SHA-256 ayrıca saxlanır.

## Qalan risklər və icra edilməyən ssenarilər

- Chromium 159, synthetic fixtures and disposable profiles only; minimum Chrome 125, all OS/browser versions and real-user sites not tested.
- Native permission and file-picker dialogs, live DevTools fallback, screen reader, contrast ratios and full WCAG/zoom coverage not tested. Popup keyboard/focus/layout and screenshot were checked.
- No max-quota soak, browser peak-memory proof, hostile-parser CPU/RAM sandbox proof, or atomic navigation/snapshot guarantee. HAR benchmark is Node/fake-indexeddb with sampled memory.
- Metadata/index memory still scales with event/URL count; CDP may materialize large objects before application budgets. File-picker fallback buffers export data in RAM.
- All tracked application/test/helper source was read. Dependencies, generated research excerpts and 108 external checkout histories were not exhaustively audited or re-executed.
- Oxlint/TypeScript/manual authorization and sink review plus tests are not a complete TypeScript taint-analysis SAST. Bandit still exits 1 for three triaged warnings; no rules were suppressed.
- Local logs and synthetic screenshots are external/ignored evidence. The report records their hashes, not captured real-user browsing data.
- Past exported files do not repair themselves. Re-export an intact stored session with 2.4.7; already uncaptured events remain missing and are reported as losses.

## GitHub nəticəsi

- Remote `https://github.com/n4hkro/catcher.git`, branch/default branch `main`; push permission true, archived false, protected false, branch rules boş. İki preflight fetch-də local/remote divergence 0/0 idi. `upstream` dəyişdirilmədi.
- Source/release commit: [`ed38a81937e93540f2038230f4b61fc400191e76`](https://github.com/n4hkro/catcher/commit/ed38a81937e93540f2038230f4b61fc400191e76), mesajı `Preserve HAR cache metadata and WARC resource identity in 2.4.7`. Dəyişən 15 fayl aşağıda və verification JSON-da sadalanır.
- `git push --dry-run origin main` və normal `git push origin main`: exit 0. `git ls-remote --heads origin main` və GitHub commit API eyni SHA-nı qaytardı. GitHub contents API-də release ZIP-in Git blob-u `b8a1d22f4e0d330815b70d0f7d48dccf11394d1e`, ölçüsü 170371 byte; lokal committed blob ilə eynidir.
- GitHub Actions [Verify extension #47567856371](https://github.com/n4hkro/catcher/actions/runs/47567856371): **success**, `2026-12-05T20:51:42Z` → `2026-12-05T20:52:33Z`, push event, source commit SHA-sı dəqiq uyğun gəlir. Ubuntu runner (`ubuntu-latest`), Node **24.22.3**, npm **11.19.1**, Chromium **159.0.8154.6**.
- CI-də `npm ci`, lint, typecheck, **64/64 unit**, dependency audit (**0 zəiflik**), browser install, **5/5 browser**, ZIP və artifact upload keçdi; fail/skip 0. `catcher-chrome` artifact-i mövcuddur; ID/digest/ölçü verification JSON-da saxlanır.
- Bir maintenance warning var: checkout/setup-node/upload-artifact `@v4` Node 20 target edir və runner onları Node 24 ilə işlədir. Job uğurludur; action major upgrade bu düzəlişə daxil edilmədi və warning açıq saxlanır.
- GitHub run/job/annotation/artifact JSON-ları və CI log hash-i lokal sübut qovluğunda və verification JSON-dadır. Bu post-push sübut ayrıca sənədləşmə commit-i ilə göndərilir; onun son remote SHA-sı və CI nəticəsi terminalda ayrıca təsdiqlənir. Commit öz SHA-sını daxilində saxlamağa cəhd etmir.

Source commit-də dəyişən fayllar:

- `README.md`
- `dist/catcher-2.4.7-chrome.zip`
- `docs/AUDIT-2.4.7.md`
- `docs/AUDIT-INVENTORY-2.4.7.md`
- `docs/RESEARCH-AND-CAPTURE.md`
- `docs/verification-2.4.7.json`
- `docs/verification.json`
- `package-lock.json`
- `package.json`
- `src/core/protocol.ts`
- `src/export/har.ts`
- `src/export/warc.ts`
- `tests/export-safety.test.ts`
- `tests/har.test.ts`
- `tests/warc.test.ts`

## Son yoxlama

Başlanğıc qorundu; bütün fayllar inventarlaşdırıldı; mənbə/konfiqurasiya oxundu; iki təsdiqlənmiş ixrac bug-u red/green testlə düzəldildi; lint/type/unit/browser/audit/build və uyğun performans yoxlamaları işlədi. Scanner xəbərdarlıqları və sınanmayan sahələr gizlədilmədi. Source/release push-u, GitHub commit/blob SHA-sı və uğurlu CI yuxarıdakı bölmədə faktiki sübutla təsdiqlənib. Son sənədləşmə commit-i üçün remote yoxlaması ayrıca icra edilir.
