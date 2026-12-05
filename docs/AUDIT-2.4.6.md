# Repository Audit Hesabatı — Catcher 2.4.6

## Başlanğıc vəziyyəti və əhatə

Repository: `C:/Users/Acer/Desktop/catcher`. Audit başlanğıcı **5 dekabr 2026, 23:51:08 Asia/Baku**; yekun yoxlamalar **6 dekabr 2026** tarixindədir. Branch `main`, başlanğıc commit `0989614f9fe1db9290cfa7964ce4500388465995`. `origin` — `n4hkro/catcher`, `upstream` — `orkhust/catcher`; yalnız origin üçün push nəzərdə tutulur. Başlanğıc tracked/index diff boş idi; 106 tracked fayl və 11 əvvəlcədən mövcud untracked unpacked build faylı qeydə alındı. İlkin byte/SHA-256 siyahısı və diff-lər lokal audit qovluğundadır.

Bütün 63 TS/Python/HTML mənbə, test və script faylı tam oxundu. Konfiqurasiya, CI, istifadə/privacy müqaviləsi, release və dependency sərhədləri yoxlandı. Dörd yeni faylla yekun əhatə **110 fayl** oldu; hər faylın məqsədi, giriş/çıxışı, asılılığı, riski və nəticəsi [inventardadır](AUDIT-INVENTORY-2.4.6.md). Generated JSON/lock, binary ZIP və vendor notice ayrıca parse/integrity/CRC/hash üsulları ilə qiymətləndirildi. Tarixi sənədlərin əvvəlki test iddiaları cari icra kimi təqdim edilmir; xarici research repoları və dependency mənbələrinin hər sətri audit edilməyib.

İcra mühiti: Windows NT 10.0.26300.0, PowerShell 7.7.0, Node 26.13.1, npm 11.20.0, Python 3.15.2, Git 2.56.0.windows.4; WXT 0.21.5, TypeScript 7.0.2, Oxlint 1.96.0, Playwright 1.65.1 və Chromium 159.0.8154.6. Təmiz `npm ci` istifadə edildi; dependency versiyaları dəyişmədi.

**Qoruma qeydi:** ilkin untracked `dist/catcher-2.4.4-chrome/` qovluğu 6 dekabr qoruma yoxlamasında tapılmadı. Səbəb müəyyən edilməyib. Tarixi ZIP-dəki 11 faylın byte-ları ilkin hash/ölçü qeydi ilə tam uyğun gəldi; yalnız çatışmayan fayllar bərpa edildi, mövcud faylın üzərinə yazılmadı. Son hash yoxlaması keçdi; bu qovluq commit-ə daxil edilmir. Ona görə fasiləsiz toxunulmazlıq iddiası verilmir, yekun məzmunun ilkin byte-lara uyğunluğu təsdiqlənir.

## Arxitektura, təhlükəsizlik və istifadə axınları

- Popup/export/DevTools admin mesajları extension sender ID və səhifə ünvanı ilə; content yazıları browser sender tab/origin və session grant ilə yoxlanır. Valibot payload tiplərini və hədlərini qoruyur. Permanent host permission və statik content script yoxdur. Dəqiq origin yoxlaması portu da nəzərə alır. Foreign/opaque frame, inherited frame, başqa tab, revoke və saxta sourceURL sərhədləri mövcud unit/Chromium testlərində keçdi.
- Background lifecycle serial növbə ilə idarə edilir. IDB v1 session/events/receipts/assets modelində `writeBatch` transaction/receipt təkrar batch-i idempotent saxlayır. Asset-lər content hash ilə saxlanır, event/file/byte hədləri tətbiq edilir; stop/drain, delete və qeyri-aktiv session qorunması testlidir. Sxem və migrasiya dəyişmir.
- Capture qatı Chrome/CDP-dən gələn məlumatı protocol/storage/export qatlarına ötürür. HTTP korrelyasiyası target/request/hop, ExtraInfo növbəsi və URL uyğunluğu ilə qurulur. Queue, stream, storage və runtime büdcələri, timeout, partial result və diaqnostika var. `debugger.ts` böyük lifecycle koordinatorudur; mövcud modul bölgüsü qorundu, əsaslandırılmamış geniş refaktor edilmədi.
- HAR metadata-sı body oxunmazdan əvvəl sıralanır; payload-lar stream ilə açılır. ZIP, site və original-source yolları traversal/reserved-name qaydaları ilə yaradılır. WARC HTTP başlıqlarını saxlanmış decoded body-yə uyğunlaşdırır. Source-map recovery yalnız bəyan edilmiş, icazəli, bounded GET-dir; external sourceRoot/section fetch yoxdur.
- Offline CLI yerli məhdud ölçülü faylları parse edir, səhifə JavaScript-ini icra etmək üçün konfiqurasiya edilmir. Canonical containment, hash yoxlaması, exclusive output və boş output directory tələbi var. Office expansion və parser say hədləri mövcuddur; bütün adversarial formatlar üçün CPU/RAM sandbox zəmanəti yoxdur.
- Hər iki rejimin DOM mətn/atribut və storage metadata-sı həssas ola bilər; deep rejimin tam URL/cookie/body/storage davranışı popup və README-də açıqdır. Lokal ixrac məxfi məlumat ehtiva edə bilər və avtomatik anonimləşdirmə deyil. Yoxlamalar yalnız sintetik fixture və disposable browser profile istifadə etdi; real istifadəçi capture-ı commit edilmədi.
- UI-də boş session, disabled action, səhv statusu, label əlaqələri, native checkbox keyboard davranışı və focus yoxlandı. 392/480 CSS px-də horizontal overflow olmadı; screenshot vizual baxışında mətn/control/focus oxunaqlıdır. Export səhifəsi olmayan session üçün error göstərir və save-i disabled saxlayır. Native permission/file picker və screen reader ayrıca sınaq edilmədi.
- Session/request/frame/target ID-ləri, diagnostics/losses və coverage qalıqları trace üçün saxlanır; telemetry/backend server yoxdur. SQL query planı, multi-tenant server login, Docker deployment, server secret rotation və SQL migration bu layihəyə tətbiq edilmir.

## İcra edilmiş yoxlamalar

Lokal sübut qovluğu: `test-results/audit-full-20261205-235108/` (Git tərəfindən ignored). Əmrlər repository kökündən icra edilib. Log ölçü/hash-ləri, mühit və əlavə fixture nəticələri [verification-2.4.6.json](verification-2.4.6.json) daxilindədir; bu fayl və `verification.json` cari nəticəni saxlayır.

| Yoxlama | Komanda | Faktiki nəticə | Sübut |
|---|---|---|---|
| İlkin lint/types/unit/dependency | `npm run lint`; `npm run typecheck`; `npm test`; `npm audit --json` | Exit 0; 58/58 unit, 0 skipped; 0 vulnerability | `baseline-*.log` |
| İlkin build/browser | `npm run test:browser` | 5/5, 0 skipped | `baseline-browser.log` |
| Minimal red regression | `node --import tsx --test --test-name-pattern='HAR (retains cached\|uses replacement)' tests/export-safety.test.ts` | **Exit 1: 1 fail, 1 pass**, gözlənilən charset xətası | `regression-har-304-before.log` |
| Minimal green regression | eyni əmr, düzəlişdən sonra | 2/2 pass | `regression-har-304-after.log` |
| Əlaqəli HAR/WARC/network | `node --import tsx --test tests/export-safety.test.ts tests/network.test.ts tests/har.test.ts` | 14/14 pass | `regression-har-related.log` |
| Təmiz install | `npm ci` | Exit 0; 38.752 s | `clean-install.log` |
| Final lint | `npm run lint` | Exit 0; 1.036 s | `final-lint.log` |
| Final type-check | `npm run typecheck` | Exit 0; 5.795 s | `final-typecheck.log` |
| Final unit/integration/parser/DB | `npm test` | **60/60**, 0 skipped; 8.746 s command | `final-unit.log` |
| Final dependency audit | `npm audit --json` | 0 info/low/moderate/high/critical | `final-dependencies.log` |
| Dependency tree | `npm ls --depth=0 --json` | Exit 0; lock graph version-only dəyişib | `dependency-tree.json` |
| Final build + E2E | `npm run test:browser` | **5/5**, 0 skipped; 42.224 s command | `final-browser.log` |
| Export performance | `npm run bench:export` | 128 body/order assertion keçdi | `final-benchmark.log` |
| Release build | `npm run zip` | Exit 0; 6.225 s | `final-zip.log` |
| Secret history scan | Gitleaks 8.30.1 `git --redact --report-format json` | 22 commit, 0 finding, exit 0 | `gitleaks-history.log/json` |
| Secret snapshot + archive | Gitleaks 8.30.1 `dir --redact --max-archive-depth 1` | Tracked snapshot, 0 finding, exit 0 | `gitleaks-snapshot.log/json` |
| Python SAST | Bandit 1.9.4 `python -m bandit -r scripts -f json` | **Exit 1**, 2 low + 1 medium; aşağıda triage | `bandit.json`, `security-summary.json` |
| Python/lock/vendor/JSON/ZIP | `python test-results/audit-full-20261205-235108/auxiliary.py` | 2 compile, 4 REST mock, 3 helper contract; 449 integrity, 13 notice, 10 tarixi ZIP | `auxiliary.json` |
| CLI/UI smoke | `node --import tsx test-results/audit-full-20261205-235108/smoke.mjs` | 8 CLI ssenarisi və UI assertion-ları keçdi, exit 0 | `smoke.json`, `popup-smoke.png` |
| Navigation hypothesis | `node --import tsx test-results/audit-full-20261205-235108/navigation-probe.mjs` | Xəta təkrarlanmadı: reload + redirect = 3 düzgün HAR hop | `navigation-probe.json` |
| Format/whitespace | `git diff --check` | Exit 0; ayrıca formatter script-i layihədə yoxdur | git diff |
| Release/inventar/keçid/final secret | `npm run verify:release`; `python test-results/audit-full-20261205-235108/final_check.py`; final Gitleaks dir | 110 inventar sətri, 66 yerli keçid, 0 qırıq keçid, 11 ZIP, 0 secret finding | `release-verify.log`, `structure-final.json`, `gitleaks-final-snapshot.log` |

Test girişləri localhost HTTP/HTML/CDP/browser fixture-ləri, fake-indexeddb, sintetik binary/format/legacy-chunk məlumatıdır. Invalid format və nonempty/existing output halları exit 1 ilə rədd edildi; bu gözlənilən nəticədir. Traversal və invalid base64 manifest-də açıq error/incomplete kimi göstərildi. Bunlar uğursuz test sayılmır. UI screenshot-u full-page-dir; popup daxilində vertical scroll normaldır.

## Tapıntıların xülasəsi

| ID | Ciddilik | Kateqoriya | Fayl | Status |
|---|---|---|---|---|
| BUG-016 | Medium | Məlumat/ixrac | `src/export/http-headers.ts:24` | Düzəldildi və red/green ilə təsdiqləndi |

Əhatə daxilində əlavə təsdiqlənmiş Critical/High tapıntı yoxdur. Bu, bütün ssenarilərdə təhlükəsizlik zəmanəti deyil. Bandit siqnalları ayrı təhlil olunur; fərziyyələr bug kimi sayılmır.

### BUG-016 — 304 təsdiqi keşdəki representation başlıqlarını itirirdi

- **Problem/fayl:** `src/export/http-headers.ts:24–34` response ExtraInfo-nu bütün header siyahısının əvəzi kimi tətbiq edirdi. `304 Not Modified` çox vaxt əvvəlki `Content-Type`/charset və Content-Length-i təkrar göndərmir. HAR buna görə saxlanmış body-ni fərqli charset ilə aça bilirdi; WARC-da isə ayrıca düzgün merge qaydası vardı.
- **Təsir:** cached 200 representation + wire 304 üçün HAR-in mətn məzmunu və başlıq metadatası səhv olurdu. Orijinal asset byte-ları və database dəyişmirdi. Xüsusilə UTF-8 və Windows-1252-də eyni zamanda valid olan byte-larda fallback səhvi aşkar etmirdi.
- **Reproduksiya:** `tests/export-safety.test.ts:76` sessiyaya `[0xc3, 0xa9]` binary body, 200 status, `Content-Type: text/plain; charset=windows-1252`, Content-Length 2 və ETag yazır. Ardınca eyni request/URL üçün yalnız ETag verən 304 ExtraInfo əlavə edilir. Həm `har()`, həm `harStream()` oxunur.
- **Gözlənilən:** mətn `Ã©`, əvvəlki charset/length saxlanır, ETag yenilənir; effective status 200 və wireStatus 304 ayrıdır. **Əvvəlki faktiki:** `é`; assertion `304 must not reinterpret cached Windows-1252 bytes as UTF-8` ilə düşdü. Red log-da 1 fail, 1 control pass var.
- **Kök səbəb:** wire validation header-ləri cached representation-un tam header dəsti sayılırdı. RFC 9111 §4.3.4 freshening qaydası və CDP Network responseReceivedExtraInfo-nun cached 200/wire 304 fərqi bu sərhədi izah edir; əsas texniki sübut lokal failing testdir.
- **Düzəliş:** yalnız uyğun request/URL, wire 304 və effective status 304 olmadığı halda çatışmayan cached başlıqlar saxlanır; təqdim edilən adlar case-insensitive əvəz olunur. Qalan cavablarda əvvəlki replace davranışı qalır. `src/export/warc.ts:115` eyni helper-i istifadə edir, təkrarlanan merge çıxarıldı. API/schema/DB formatı dəyişmir.
- **Doğrulama:** 2 yeni unit regression əvvəl/sonra, 14 əlaqəli test, 60/60 final unit və 5/5 real Chromium. Control testi charset-in açıq əvəzini, adi 200 ExtraInfo-nu və başqa URL-in rəddini yoxlayır. `tests/browser/runtime.test.ts:141` real cache-validation HAR body-si və Content-Type saxlanmasını, mövcud WARC assertion-ları da format uyğunluğunu yoxlayır.
- **Qalan risk:** əvvəl yaradılmış HAR avtomatik düzəlmir; saxlanmış sessiya yeni versiya ilə yenidən ixrac edilə bilər. Əvvəldən müşahidə edilməmiş header/body bərpa olunmur. İxrac brauzerin decoded representation-udur, tam wire/TLS capture deyil.

## Scanner nəticələrinin triage-ı və fərziyyələr

Bandit `B404` (`audit_research.py:12`) və `B603` (`:130`) subprocess istifadəsini göstərdi. Bütün çağırış yerləri sabit `git`/`rg` argument vector-u göndərir, `shell=True` yoxdur, xarici repo proqramı icra edilmir. PATH-dəki lokal executable-a etibar qalır. `B310` (`search_github.py:68`) generic URL scheme siqnalıdır; başlanğıc URL sabit HTTPS GitHub endpoint-dən və urlencode query-dən qurulur. Scheme/host/query/40-second timeout, nullable metadata, timeout və malformed response dörd mock contract-da yoxlandı. TLS və urllib-in standart redirect siyasətinə etibar qalır. Mövcud giriş müqaviləsində təsdiqlənmiş exploit göstərilmədi; qaydalar suppress edilmədi, scanner exit 1 gizlədilmədi.

TypeScript üçün Oxlint, strict/unused compiler, tam mənbə baxışı və davranış testləri istifadə edildi; tam taint/dataflow scanner işlədilmədi. Gitleaks 8.30.1 və Bandit 1.9.4 mövcud lokal audit alətlərindən çağırıldı; Gitleaks binary SHA-256 verification JSON-dadır. Secrets skanları redacted rejimdədir; 0 finding hər növ credential/supply-chain riskinin yoxluğu demək deyil.

Main-frame request-in document ID-si naviqasiya zamanı dəyişib HAR hop-larını bölə bilər fərziyyəsi real Chromium-da ayrıca yoxlandı. Bu fixture-də ID bütün fazalarda boş və ardıcıl idi; reload üçün 200, redirect üçün 302 və destination üçün 200 olmaqla üç düzgün entry alındı. Bug elan edilmədi və source kod dəyişdirilmədi. DOM traversal və parser maksimum resurs davranışı üçün ölçülməmiş ehtimallar da təsdiqlənmiş nasazlıq kimi təqdim edilmir.

## Performans, release və geriyə uyğunluq

Node/fake-indexeddb benchmark-da 1 MiB body 128 dəfə referans edilir; çıxış **134341606 byte**, 128 düzgün/sıralanmış entry, **1007.9299 ms**, **127.11 MiB/s** oldu. Heap əvvəl 10165208, sampled peak 58423224, GC-dən sonra 10625816 byte; RSS əvvəl 64659456, sampled peak 216588288 byte idi. Bu bir sintetik lokal ölçmədir; browser peak, disk/network throughput, maximum quota, adversarial parser və uzun soak testi deyil. Digər alətlərlə eyni audit mühitində icra edilib; buraxılışlararası performans müqayisəsi iddia edilmir.

Versiya package, lock root, protocol və README-də 2.4.6 edildi. Dəyişən məhsul kodu yalnız HTTP header merge və WARC reuse-dur; iki unit regression və real browser assertion əlavə olundu. Yeni `dist/catcher-2.4.6-chrome.zip` 170342 byte-dır; əvvəlki on ZIP qorunur. API, CATCHER formatı, limitlər və IndexedDB v1 sxemi dəyişmir; migration tələb olunmur.

`npm run verify:release -- --update` və ayrıca `npm run verify:release` exit 0 verdi. ZIP-in 11 entry-sinin CRC-si, manifest/versiyası və build byte-ları uyğun gəldi; permanent host permission və statik content script yoxdur. ZIP SHA-256: `e93f846155917d78dd41347f43c513672d0fed49c677b98712cfdfd2d2352a61`; 69 source/config faylının raw-byte fingerprint-i: `8e0b5a9e01ff725fb365336eee64c4a8eb0836b2e6209e1372fb28aa3cb68a2d`. Verifier testləri əvəz etmir; testlər yuxarıda ayrıca icra olunub. Raw-byte fingerprint checkout line-ending çevrilməsindən təsirlənə bilər.

Rollback artifact-ı `dist/catcher-2.4.5-chrome.zip`-dir; həmin versiyada BUG-016 qalır. Mövcud unpacked extension qovluğunu yeniləmək və Reload etmək normal quraşdırma axınıdır. Extension-u silib yenidən quraşdırmaq browser storage-ını itirə bilər; lazım olan sessiyaları əvvəl ixrac etmək lazımdır. Chrome Web Store publish, force push, history rewrite və production deploy edilməyib.

## Qalan risklər və icra edilməyən ssenarilər

- Real test Chromium 159 və sintetik localhost fixture-ləridir. Minimum Chrome 125, bütün stable browser/OS kombinasiyaları, müəssisə siyasətləri və real istifadəçi saytları yoxlanmadı.
- Native permission/file picker, ayrıca açıq DevTools fallback, screen reader, bütün zoom səviyyələri və tam WCAG audit edilmədi. Label, keyboard, native focus və iki popup eni yoxlandı.
- Naviqasiya və DOM/MHTML/storage snapshot bütövlükdə atomik deyil. MHTML/PNG görünən xarici resurs/frame məzmununu ehtiva edə bilər. Bəzi CDP/IDB dəyərləri application büdcəsindən əvvəl brauzerdə materialize olunur.
- Main-world Blob/shader observation səhifə davranışından gəlir; kriptoqrafik etibarlı sübut deyil. Getter/proxy, locked OPFS, opaque frame, shared/service-worker internals, DRM və tam offline replay məhdudiyyətləri coverage/loss qeydlərində göstərilir.
- Böyük metadata siyahısı və file-picker olmayan export fallback RAM istifadə edə bilər. Maksimum session quota, davamlı mutation/stream, saatlarla soak, bütün malformed parser arxivləri və CPU/memory sandbox təminatı yoxlanmadı.
- `npm ci` lodash.isequal deprecation və cbor-extract/esbuild install-scripts allowlist xəbərdarlıqları verdi. Təmiz install, parsers və build keçdi; native optional acceleration-a zəmanət verilmir. Dependency upgrade bu data-export düzəlişinə daxil edilmədi.
- Research JSON-ları parse və kontekst üzrə yoxlandı; xarici 108 checkout bu dəfə replay edilmədi. Xarici repo testləri, bütün dependency kodu/tarixçəsi və tarixi audit iddiaları yenidən tam yoxlanmış deyil.
- Audit köməkçi skripti ilk qoruma yoxlamasında çatışmayan untracked qovluğa görə dayandı; bərpadan sonra keçdi. İlk version patch `as const` fərqinə görə tətbiq olunmadı; fayllar yenidən oxunub dəqiq target ilə düzəldildi. Bunlar məhsul bug-u və ya keçmiş test kimi göstərilmir.

## GitHub nəticəsi

Preflight API `n4hkro/catcher`, default `main`, archived=false, push səlahiyyəti, protected=false və boş rules siyahısını təsdiqlədi. `git fetch origin`, `git ls-remote` və `HEAD...origin/main` müqayisəsi başlanğıc commit-də 0/0 fərq göstərdi. Yekun diff və 13-fayllıq staged siyahı allowlist ilə tutuşduruldu; `git diff --cached --check` və redacted Gitleaks staged scan exit 0 verdi, 0 secret finding oldu.

Mənbə/buraxılış commiti: `e5e68511286c0b8e5c0f70f69c2ee24224672da7` — `Preserve cached response headers in HAR and verify 2.4.6`. `git push --dry-run origin main` və `git push origin main` exit 0 verdi. `git ls-remote --heads origin main` və GitHub commit API eyni SHA-nı təsdiqlədi. `upstream`-ə push, force push, history rewrite və deployment edilmədi.

GitHub Actions **Verify extension**, run **47564477937**, bu SHA üçün **success** ilə tamamlandı; tamamlanmış run-un yenilənmə vaxtı `2026-12-05T20:18:01Z` (UTC), `2026-12-06T00:18:01+04:00` (Asia/Baku). Ubuntu/Node 24 job-unda install, lint, type-check, **60/60 unit**, **0 dependency vulnerability**, **5/5 Chromium (0 skipped)**, ZIP build və artifact upload addımları keçdi; job 57 saniyə çəkdi. Run/job/step/annotation/artifact qeydləri və log hash-i verification JSON-larındadır. Actions artifact digest-i GitHub-un artifact qablaşdırmasına aiddir; lokal extension ZIP hash-i ilə eynilik iddiası verilmir.

CI bir xəbərdarlıq verdi: `checkout@v4`, `setup-node@v4` və `upload-artifact@v4` Node 20 target edir və runner tərəfindən Node 24-də işlədir. Bu, uğursuz yoxlama deyil; gələcək CI maintenance riski kimi açıq saxlanır. Xam annotation verification JSON-dadır.

Bu nəticələr ayrıca yalnız sənədləşmə commit-i ilə saxlanır; onun push-dan sonrakı uzaq SHA-sı da terminal nəticəsində yoxlanır. Əvvəlki on tarixi ZIP dəyişməyib; ilkin 11 untracked unpacked fayl yekunda başlanğıc SHA-256-larına uyğundur və commit-ə daxil deyil.

## Son yoxlama

Başlanğıc vəziyyəti və ilkin hash-lər, bütün source/riskli yollar, arxitektura/auth/data-loss, təsdiqlənmiş bug-un red/green düzəlişi, təmiz install və 60/60 unit + 5/5 Chromium tamamlandı. Dependency və secret scan təmizdir; Bandit-in 3 xəbərdarlığı təhlil edildi və exit 1 açıq saxlandı. 110 inventar sətri, 66 yerli keçid (0 qırıq), 11 ZIP, cari build/release fingerprint, diff/staged allowlist və source push/CI uğuru təsdiqləndi. Native dialog/DevTools, minimum Chrome 125, tam WCAG, maximum-quota/soak və hostile-parser sərhədləri ayrıca məhdudiyyət kimi saxlanır.
