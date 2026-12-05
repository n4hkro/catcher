# Repository Audit Hesabatı — Catcher 2.4.5

## Başlanğıc vəziyyəti və əhatə

Audit 5 dekabr 2026, Asia/Baku vaxtı ilə aparılıb. Repository `C:/Users/Acer/Desktop/catcher`, branch `main`, başlanğıc commit `e5996e80076c012b94d0da24e75677c88c785c8a` idi. İş ağacı, staged diff və untracked siyahı boş idi; əvvəlcədən mövcud istifadəçi dəyişikliyi yox idi. Hədəf `origin` — `https://github.com/n4hkro/catcher.git`; `upstream` yalnız istinad remote-udur və ora push edilmir.

Başlanğıc 102 tracked faylın byte/sətir/SHA-256 inventarı saxlanılıb. Bütün 63 TS/Python/HTML mənbə, test və script faylı sətir-sətir oxunub; konfiqurasiya, CI və giriş sənədləri ayrıca yoxlanıb. Dörd yeni buraxılış/audit faylı ilə yekun inventar 106 fayldır. [Fayl üzrə məqsəd, müqavilə, risk və nəticələr](AUDIT-INVENTORY-2026-12-05-PROTOCOL.md) ayrıca verilir. Generated məlumatların yoxlanması manual kod baxışı kimi təqdim edilmir.

Mühit: Windows 11, PowerShell 7.7, Node 26.13.1, npm 11.20.0, Python 3.15.2, Git 2.56.0.windows.4, WXT 0.21.5, TypeScript 7.0.2, Oxlint 1.96.0, Playwright 1.65.1 və real Chromium 159.0.8154.6. Layihə Chrome MV3 extension və offline TypeScript CLI-dır; Python script-ləri ayrıca research metadata-sı yaradır.

Xam loglar və sintetik fixture/screenshot-lar ignored `test-results/audit-2026-12-05-protocol/` qovluğundadır. İcra nəticələri, log hash-ləri və buraxılış hash-i [verification-2.4.5.json](verification-2.4.5.json) daxilindədir; [verification.json](verification.json) eyni cari nəticəni göstərir. Tarixi hesabatlar və ZIP-lər dəyişdirilməyib; onların nəticələri bu auditdə təzədən icra edilmiş test kimi sayılmır.

## Arxitektura və təhlükəsizlik qiymətləndirməsi

| Sahə | Yoxlanan müqavilə və nəticə |
| --- | --- |
| Girişlər və modul sərhədləri | Background admin/content mesajlarını, popup/export UI-ni və Chrome lifecycle-ını əlaqələndirir. Capture modulları ortaq protocol/URL qaydaları və storage I/O üzərindən işləyir; export ayrıca streaming serializer-lərə bölünüb. Debugger koordinatoru böyükdür, lakin bu auditdə sübutsuz refaktor edilmədi. |
| Auth, origin və tab sərhədi | Extension sender ID, admin səhifəsinin extension URL-si, content tab/frame/origin və strict Valibot mesaj sxemi yoxlanır. Browser security origin sourceURL-dən üstün tutulur; opaque/foreign frame, başqa tab, icazə ləğvi və inherited frame ssenariləri unit və Chromium testlərində keçdi. Server login/tenant sistemi yoxdur. |
| Session və məlumat bütövlüyü | IndexedDB-də session/event/receipt/asset store-ları, compound açarlar, atomik batch receipt dedup, content hash və completed-session silmə qaydaları oxundu. Duplicate batch, concurrent session, kvota, dayandırma/drain, byte round-trip və readonly sayt storage-ı test edildi. DB adı/version 1 və public format dəyişmir; migration yoxdur. |
| Növbə, retry və partial failure | CDP timeout, bounded FIFO/backpressure, target/request namespace, stream prefix/limit, teardown və pending request natamamlığı yoxlandı. Content ack/retry, queue overflow, snapshot API failure/manual retry, worker və permission lifecycle-ı testlərdə var. |
| Network və ixrac | Redirect/ExtraInfo, cached status, UTF-8/binary, WS/SSE, body hash və HAR/WARC header/body uyğunluğu yoxlandı. HAR metadata sıralandıqdan sonra body-lər axınla oxunur; cancellation və source path təhlükəsizliyi test edildi. |
| Xarici I/O və injection | Source map GET yalnız bəyan edilmiş və icazəli URL-lərə bounded qaydada gedir. CLI realpath ilə traversal/junction çıxışını rədd edir, ölçü həddi və exclusive write tətbiq edir. Parserlər sayt JS-ni icra etmir. Backend SQL, shell endpoint, server CSRF və server SSRF səthi yoxdur. |
| Məxfilik və müşahidə | Hər iki capture rejimi həssas məlumat saxlaya bilər; dərin rejim cookie/body/storage ehtiva edir. Popup/README bunu açıq bildirir. Session/request/frame ID-ləri, diagnostic, losses və coverage qismənliyi göstərir; bunlar istehsal telemetry/SLA sistemi deyil. Lokal capture-lar ignore edilir. |
| UI və accessibility | 13 control-un adı, Tab/Space/Enter, checkbox, empty/error/retry vəziyyətləri, disabled əməliyyatlar və `role=status` yoxlandı. 392 px popup və 320/1280 px export səhifəsində horizontal overflow yox idi; screenshot-lar vizual baxışdan keçdi. Body mətninin ağ fonda kontrastı 15.85:1-dir; bu, tam WCAG sertifikasiyası deyil. |
| Config, CI və release | Strict TypeScript, warnings-as-error lint, minimum Chrome 125, optional host permissions, session zamanı dynamic content registration, CSP və read-only CI permissions oxundu. CI install/lint/types/unit/audit/browser/ZIP işlədir. Server/Docker/production deploy və secret rotation infrastrukturu yoxdur. |

## İcra edilmiş yoxlamalar

Əmrlər repository kökündən icra edilib. Aşağıdakı lokal köməkçi yollar `test-results/audit-2026-12-05-protocol/` qovluğuna aiddir; onlar sintetik audit artifact-larıdır.

| Yoxlama | Əmr/giriş | Nəticə və sübut |
| --- | --- | --- |
| İlkin lint/type/unit/browser | `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:browser` | Keçdi: 53 unit və 5 Chromium testi; `baseline-*.log`. |
| Red unit reproduksiya | Yeni 5 storage testi, ilkin serializer | Gözlənilən uğursuzluq: 5/5 testi bug-u tutdu; `storage-remainder-before.log`. |
| Green və əlaqəli testlər | Eyni 5 test, sonra `state` + `deep-additions` | 5/5 və 18/18 keçdi; `storage-remainder-after.log`, `storage-related.log`. |
| Red Chromium reproduksiya | Yeni dense fixture, əvvəlki 2.4.4 build-i | `Dense array must stop...` assertion-u uğursuz oldu. Əvvəlcə build-in bütün fayllarının 2.4.4 ZIP-i ilə eyniliyi yoxlanmışdı; `storage-browser-before.log`. |
| Təmiz dependency quraşdırılması | `npm ci` | 140.087 s, exit 0; 346 paket quraşdırıldı. İki optional native install-script xəbərdarlığı aşağıda qeyd olunur. |
| Yekun lint | `npm run lint` | 1.668 s, exit 0; `final-lint.log`. |
| Yekun types / unused | `npm run typecheck`; `node_modules/.bin/tsc --noEmit --noUnusedLocals --noUnusedParameters` | Hər ikisi exit 0; typecheck 13.625 s; `final-typecheck.log`, `unused-types.log`. |
| Yekun unit/integration | `npm test` | 58/58, 0 skipped, 13.713 s; `final-unit.log`. |
| Yekun build/E2E | `npm run test:browser` | Build və 5/5 real MV3/collector/frame/deep/runtime sınağı, 0 skipped, 100.764 s; `final-browser.log`. |
| Dependency audit/tree | `npm audit --json`; `npm ls --all --json` | Exit 0; bütün severity-lər üzrə 0 zəiflik, tree xətası yoxdur. 449 lock qeydi HTTPS registry və SHA-512 integrity üzrə ayrıca yoxlandı. |
| CLI təhlükəsizlik/readback | `node --import tsx test-results/audit-2026-12-05-protocol/cli-safety.mjs` | 13/13 yoxlama və 4 CLI invocation keçdi; traversal/junction, overwrite, oversized/directory/unsupported input və legacy incomplete chunk daxildir. |
| UI smoke və vizual baxış | `node test-results/audit-2026-12-05-protocol/ui-smoke.mjs` | Keçdi, pageerror yoxdur; `ui-smoke.json`, `ui/popup.png`, `ui/export-empty.png`. |
| Python/contract | `python test-results/audit-2026-12-05-protocol/auxiliary.py` | İki script compile edildi, 4 mocked GitHub REST müqaviləsi keçdi: success/zero-star/null license, timeout, malformed response, missing fields. Canlı yeni search aparılmadı. |
| Secret tarixi | `gitleaks git --redact --no-banner --log-opts=--all --report-format=json .` | Gitleaks 8.30.1: 20 commit, 7.82 MB, 0 leak; `gitleaks-history.json`. |
| Python SAST | `python -m bandit -r scripts -f json` | Bandit 1.9.4 exit 1: 2 Low, 1 Medium; hamısı ayrıca triage edildi. Sıfır xəbərdarlıq iddiası yoxdur; aşağıdakı izaha baxın. |
| Performans | `npm run bench:export` | 128 × 1 MiB body referansı, 134341606 byte HAR; payload və sıra assertions keçdi; 1558.848 ms, 82.188 MiB/s. |
| ZIP build | `npm run zip` | Exit 0; 170334 byte, 11 fayl. ZIP rebuild-in bütün faylları browser testində işlənmiş build-lə byte/hash üzrə eynidir. |
| Son struktur/release/secret snapshot | JSON, Markdown keçidləri, inventar, CRC, verifier və Gitleaks directory | Keçdi: 106 fayl/inventar sətri, 62 yerli keçid, 13 JSON, 10 ZIP; 0 qırıq keçid. Gitleaks directory + archive depth 1: 0 leak. `verify:release -- --update` və ayrıca `verify:release` exit 0. |
| Research inventar replay | `python scripts/audit_research.py C:\Users\Acer\Desktop\catcher-research-repos test-results/audit-2026-12-05-protocol/research-replay` | Keçdi: 108 repo, 273 əsas + 2367 əlaqəli modul, 108981 fayl; tam JSON və cədvəl eynidir. Xarici repo kodu icra edilmədi. |

Formatter check üçün layihədə ayrıca script/config yoxdur; mövcud üslub qorundu və `git diff --check` istifadə edilir. Backend endpoint latency, SQL query plan, migration və server tenant testləri bu repository-yə tətbiq edilmir.

Aralıq uğursuzluqlar məhsul bug-u kimi sayılmır: ilkin `verify:release` yeni regression testləri artıq əlavə edildikdən sonra işlədilmişdi və köhnə source fingerprint-i düzgün olaraq rədd etdi; ilk dependency-audit köməkçi shell invocation-u arqument ötürmə xətasına görə npm usage çıxardı. Loglar saxlanıldı. Audit əmri birbaşa təkrar işlədildi və exit 0/0 zəiflik verdi; cari release verifier ayrıca keçdi. İlk struktur yoxlaması icra zamanı yaranmış untracked `dist/catcher-2.4.4-chrome/` qovluğundakı 11 əlavə faylı da saydığı üçün 117/106 uyğunsuzluğu göstərdi. Həmin faylların tarixi ZIP-lə byte eyniliyi təsdiqləndi; qovluq yerində qorundu və commit/inventarın 106 publishable faylından ayrıca saxlanıldı.

## Tapıntıların xülasəsi

| ID | Ciddilik | Kateqoriya | Fayl | Status |
| --- | --- | --- | --- | --- |
| BUG-015 | Medium | Məntiq / performans / məlumat əhatəsi | `src/capture/page-state.ts:44` | Düzəldildi; 5 yeni unit regression və real Chromium red/green sübutu var. |

### BUG-015 — kiçik müsbət büdcə qalığı serialization dövrünü dayandırmırdı

- **Problem:** collection/cursor guard yalnız büdcənin sıfır və ya limitə çatmasını yoxlayırdı. Qalıq müsbət, lakin 64 byte-lıq dəyər overhead-indən kiçik olduqda `spend(64)` rədd edilir, sayğac dəyişmir və növbəti iteration yenə işləyirdi.
- **Təsir:** sıx Array/Object/Map/Set və çoxlu kiçik IDB record-ları hesablanmamış `Truncated` marker-ləri ilə böyüyür, nəzərdə tutulan value/global büdcəsini aşan JSON və lazımsız CPU/obyekt allocation-u yaradırdı. Sonrakı məlumatın capture əhatəsi azalırdı. Saytın DB-si dəyişmirdi; auth bypass və ya uzaqdan kod icrası göstərilməyib.
- **Reproduksiya:** `valueBytes: 512` ilə 1000 elementli Array/Object/Map/Set; `bytes: 512` ilə 1000 qısa string record-u. Real Chromium fixture-də 1 MiB default value büdcəsinə qarşı `['dense-fixture', ...50000 sıfır]` saxlanır.
- **Gözlənilən:** növbəti dəyərə yer qalmayanda oxunuş dayanır, az sayda terminal marker və `complete: false` qaytarılır; original dəyər qorunur.
- **Faktiki:** ilkin serializer-də bütün 5 yeni unit testi və real Chromium dense assertion-u uğursuz oldu. Mövcud 53 unit test bu xüsusi qalıq halını tutmurdu.
- **Sübut:** `tests/state.test.ts:134`, `tests/state.test.ts:156`, `tests/browser/deep.test.ts:442`; yuxarıdakı red/green loglar.
- **Kök səbəb:** loop/cursor precondition-u ilə `spend`-in minimum dəyər xərcinin fərqli olması.
- **Düzəliş:** ortaq `valueOverhead = 64`; global availability və collection guard-ları növbəti minimum overhead üçün yer tələb edir. Həmin sabit əvvəlki encoder/hole hesablamasında da istifadə olunur. Dəyişiklik yalnız serializer şərtlərini və regression fixture-lərini əhatə edir.
- **Doğrulama:** 5/5 hədəf, 18/18 əlaqəli, 58/58 tam unit və 5/5 Chromium sınağı keçdi. Unit testlər saxlanmış orijinal Array/Object/Map/Set dəyərinin dəyişmədiyini yenidən oxuyur; Chromium record/store natamamlığını və bounded output-u yoxlayır.
- **Qalan risk:** byte büdcəsi conservative accounting-dir, bütün JSON schema/terminal marker overhead-ləri üçün dəqiq wire-size zəmanəti deyil. Böyük IDB dəyəri serialize edilməzdən əvvəl brauzer tərəfindən materialize edilir; bu düzəliş upstream browser allocation limitini dəyişmir.

## Scanner nəticələrinin triage-ı

Bandit-in `B404` (`audit_research.py:12`) və `B603` (`audit_research.py:130`) xəbərdarlıqları readonly metadata üçün `subprocess` istifadəsinə aiddir. Bütün call site-lər sabit `git`/`rg` argument vector-u göndərir, shell açılmır və xarici repo proqramları işə salınmır. PATH-dəki git/rg executable-larına etibar lokal mühit fərziyyəsi olaraq qalır.

`B310` (`search_github.py:68`) ümumi URL scheme xəbərdarlığıdır. İlkin URL sabit `https://api.github.com/search/repositories` və urlencode edilmiş query-dən qurulur; scheme/host/query/timeout contract testində yoxlandı. GitHub/TLS və urllib-in standart redirect siyasətinə etibar qalır. Bu input müqaviləsində təsdiqlənmiş exploit tapılmadı; qaydalar suppress edilmədi və scanner exit 1 açıq saxlanıldı. Tam TypeScript taint scanner işlədilmədi; TS üçün Oxlint, strict/unused compiler yoxlaması, manual təhlükəsizlik baxışı və davranış testləri aparıldı.

## Performans, paket və geriyə uyğunluq

Synthetic HAR ölçməsində heap əvvəl 10167032, sample peak 55371816, GC-dən sonra 10620936 byte; RSS əvvəl 67391488, peak 184340480 byte idi. 1 MiB unikal body-nin 128 dəfə referans edilməsi 134341606 byte çıxış verdi. Bu Node/fake-indexeddb ölçməsidir; browser peak RAM, disk/network throughput, maximum quota və uzunmüddətli soak testi deyil.

Versiya `package.json`, lock root və protocol-da 2.4.5 edildi; dependency versiyaları dəyişmədi. `dist/catcher-2.4.5-chrome.zip` yeni artifact-dır; əvvəlki doqquz ZIP saxlanır. 13 notice paketinin versiyası lock ilə, notice byte-ları build ilə tutuşduruldu. ZIP SHA-256: `c7cd09b69f266c448aa2b992a3edfd6df580a49ff2d4e8afbe29bd787e7e02af`; 69 source/config faylının xam-byte fingerprint-i: `00c155ee8e3219f5a676cd9a7722ca533c23630f3c57a19500bc7d03749bb0f6`. API, `CATCHER`, `CATCHER_PAGE_STATE_V1` və extension IndexedDB sxemi dəyişmir. Yeni davranış büdcə çatmadıqda daha tez və açıq natamamlıqla dayanır.

Rollback üçün əvvəlki `dist/catcher-2.4.4-chrome.zip` saxlanır; migrasiya tələb olunmur, lakin BUG-015 həmin versiyada qalır. Unpacked extension-u silib yenidən quraşdırmaq browser storage-ını itirə bilər; lazım olan sessiyaları əvvəlcə ixrac etmək lazımdır. Mövcud extension qovluğunu yeniləmək və Reload etmək quraşdırma axınıdır. Bu auditdə Chrome Web Store publish və production deploy aparılmır.

## Qalan risklər və icra edilməyən ssenarilər

- Real sınaq Chromium 159 və lokal sintetik HTTP fixture-ləridir. Chrome 125, bütün stable brauzer/OS kombinasiyaları, təşkilat siyasətləri və real istifadəçi saytlarının uyğunluğu ayrıca sınanmayıb.
- OS permission/file picker dialoqları, screen reader, 200% zoom və tam WCAG audit yoxdur. Export fallback/browser ZIP readback və əsas UI səhv/boş vəziyyətləri yoxlanıb.
- DevTools static fallback kodu oxunub/type-check edilib; ayrıca canlı açıq DevTools sessiyası bu auditdə test edilməyib.
- MHTML/PNG görünən xarici resurs/frame məzmununu ehtiva edə bilər; navigation ilə snapshot atomik deyil. Runtime/CDP cavabları bəzi application limitlərindən əvvəl brauzer yaddaşında yarana bilər.
- Main-world Blob/shader hook məlumatı səhifə davranışından gəlir və kriptoqrafik etibarlı sübut deyil. Heap/proxy/getter, locked OPFS, opaque frame, shared/service worker internals, DRM və tam offline replay əhatəsi məhduddur; diagnostic/coverage/loss qeydləri bu boşluqları bildirir.
- Çox böyük session-da metadata siyahısı və file-picker olmayan fallback RAM istifadə edir. Davamlı mutation/stream, maksimum quota və saatlarla soak/fault-injection testi aparılmayıb.
- `npm ci` cbor-extract və esbuild üçün allowScripts xəbərdarlığı verdi. Təmiz install, parser testləri və build keçdi; optional native acceleration-a zəmanət verilmir. Dependency advisory/secret skanı sıfır nəticə ilə bütün supply-chain risklərini istisna etmir.
- Research checkout-larının bütün mənbələri və testləri, node_modules kodunun hər sətri və keçmiş audit iddialarının hər biri yenidən manual audit edilməyib. Research replay metadata/hash uyğunluğu üçündür; yeni internet repo axtarışı deyil.

## GitHub nəticəsi

Preflight GitHub API `n4hkro/catcher` repository-sini, default `main`, push səlahiyyətini, `protected: false` və boş branch rules siyahısını təsdiqlədi. Remote `main` başlanğıc commit ilə eyni idi. Hədəf adi fast-forward `origin/main` push-dur; force push, history rewrite və deploy yoxdur.

Mənbə və 2.4.5 buraxılış commiti: `e0d069ed445e241b9fce4217b25d66fc8431fdf9` — `Bound storage serialization remainders and verify 2.4.5`. 13 məqsədli fayl commit edildi. Dry-run və normal `git push origin main` exit 0 verdi; `git ls-remote` və GitHub commit API eyni SHA-nı təsdiqlədi.

GitHub Actions `Verify extension`, run `47561002922`, həmin SHA üçün **success** nəticəsi ilə 5 dekabr 2026, 19:42:15 UTC / 23:42:15 Asia/Baku vaxtında tamamlandı. Ubuntu/Node 24 job-u 1 dəqiqə 7 saniyə çəkdi; install, lint, type-check, 58/58 unit, 0 dependency zəifliyi, 5/5 Chromium (0 skipped), ZIP build və `catcher-chrome` artifact upload keçdi. Machine-readable run/job/annotation/artifact və log hash-ləri verification JSON-larındadır. CI artifact digest-i Actions-ın qablaşdırılmış artifact-ına aiddir; lokal extension ZIP hash-i ilə qarışdırılmır.

Run bir xəbərdarlıq verdi: `checkout@v4`, `setup-node@v4`, `upload-artifact@v4` Node 20 target edir və GitHub tərəfindən Node 24-də işlədir. Bu, uğursuz yoxlama deyil; gələcək CI maintenance riski kimi açıq saxlanır. İlk `gh run watch` default olaraq `upstream` repository-sinə baxıb 404 verdi; `--repo n4hkro/catcher` ilə düzgün run izlənildi. `upstream`-ə push edilmədi.

Bu təsdiq ayrıca yalnız sənədləşmə commit-i ilə saxlanır; onun push-dan sonrakı remote SHA-sı da ayrıca yoxlanır. 11 untracked tarixi unpacked build faylı yerində qalıb; onlar commit-in hissəsi deyil.

## Son yoxlama

Başlanğıc vəziyyəti, tam mənbə oxunuşu, arxitektura/təhlükəsizlik/data-loss baxışı, təsdiqlənmiş bug üçün red/green regression, təmiz install və lokal lint/types/unit/browser yoxlamaları tamamlanıb. Son inventar/link/release/secret snapshot yoxlamaları da keçdi. Mənbə/buraxılış commit-inin normal push-u və uzaq CI uğuru təsdiqləndi; qorunan 11 untracked köhnə build faylı commit-ə daxil deyil.
