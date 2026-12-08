# Prompt hazırlığı üçün repository qeydləri

Tarix: 7 dekabr 2026. Məqsəd: Catcher üçün konkret kod və yoxlama sübutlarına əsaslanan agent promptu hazırlamaq. Bu işdə tətbiq koduna düzəliş və ya yeni release edilməyib.

## Başlanğıc

- Repo: `C:\Users\Acer\Desktop\catcher`.
- HEAD: `5638b47e540fa0740e3b8d31fc7e3bc702837396`.
- İşçi ağacdakı versiya: 2.5.0. Başlanğıcda 25 tracked fayl dəyişdirilmişdi; əlavə untracked 2.4.8/2.5.0 source/test/doc/release faylları vardı. Prompt cari işçi ağacına əsaslanır, yalnız HEAD-ə yox.
- Node v26.13.1; npm 11.20.0; Windows/PowerShell; browser testləri Chromium 159.0.8154.6.
- Əsas arxitektura: WXT, strict TypeScript, MV3 service worker, content collector, `chrome.debugger`/CDP, IndexedDB/`idb`, `zip.js`, `warcio`, offline Node parserləri.
- Manifest: minimum Chrome 125, optional HTTP/HTTPS host permissions; `unlimitedStorage` hazırda yoxdur.
- `research-inventory.json` daxilində 108 xarici repo qeydi var. Bu qeydlər keçmiş araşdırmadır, 108 reponun cari kodunun bu sessiyada yenidən auditi deyil.

İşçi kodun capture/storage/export/CLI/UI axınları, konfiqurasiya və release/CI yolları, əlaqəli regression testləri və mövcud araşdırma/audit qeydləri nəzərdən keçirildi. Dependency mənbələrinin, generated research JSON-dakı bütün mətnin, tarixi ZIP-lərin və bütün xarici repo tarixçələrinin tam audit edildiyi iddia olunmur. Aşağıdakı nəticələr yeni, ayrıca həyata keçirilmiş yoxlamalardır.

## Faktiki yoxlamalar

| Komanda | Nəticə |
| --- | --- |
| `npm run lint` | Exit 0 |
| `npm run typecheck` | Exit 0 |
| `npx tsx --test --test-concurrency=2 tests/*.test.ts` | 70 pass, 0 fail, 0 skip; təxminən 22 s |
| `npm run test:browser` | Build uğurlu; 8 pass, 0 fail, 0 skip; təxminən 102 s |
| `npm audit --json` | 0 bildirilmiş zəiflik |
| `npm run bench:export` | Exit 0; 128 HAR entry, 134 345 190 ixrac baytı; təxminən 1.08 s |
| `npm run verify:release` | Exit 0; mövcud source/build/ZIP fingerprint uyğunluğu təsdiqləndi |
| `git diff --check` | Exit 0; ayrıca LF/CRLF xəbərdarlıqları vardı |

Benchmark 1 MiB eyni body-ni 128 dəfə ixrac edir, `fake-indexeddb` istifadə edir. Ölçülən Node heap peak təxminən 64.8 MiB, RSS peak təxminən 234.1 MiB-dir. Bu, brauzerdə 1 GiB fərqli məlumat toplama, disk-full, maksimum kvota və uzun sessiya sınağı deyil.

Mövcud release ZIP: `dist/catcher-2.5.0-chrome.zip`, 182 735 bayt, 13 fayl, SHA-256 `934f245cf7b6c2b6c054b3b948f6c8df62f1096550db1ae803d4f24a04cbfbee`.

Source fingerprint: `1d42b18f8eae2003dcc2227abd8b5bc1afa5e705c0bda7b176a19ae17ff3407a`. Verifier 77 source/build-input faylını əhatə etdi. Yeni prompt və bu qeyd həmin fingerprint-in sənədlərdən kənar scope-unu dəyişmir.

Testlərin keçməsi bütün qüsurların aradan qalxdığını göstərmir. Browser testlərində gözlənilən partial/unavailable diaqnostikalar qalır. Cari yoxlama real istifadəçi hesabında aparılmayıb, minimum Chrome 125 yoxlanılmayıb və bu sessiyada yaranan UI şəkilləri ayrıca vizual audit edilməyib.

## Prompt üçün əsas tapıntılar

| ID | Status | Mənbə | Müşahidə və nəticə |
| --- | --- | --- | --- |
| PR-01 | Kod və sintetik reproduksiya ilə təsdiq | `src/core/protocol.ts:5`, `src/storage/database.ts:214`, `src/capture/native-observer.ts:236` | Bütün tablar eyni event/file/byte limitini bölüşür; storage dəyişiklikləri ayrıca asset-dir. 1000 kiçik fərqli storage artefaktından sonra başqa tabın API body-si rədd edildi. |
| PR-02 | Kod və `summarize()` reproduksiyası ilə təsdiq | `cli/analyze.ts:43` | Controls/network/interactions/diagnostics çıxışlarında tab provenance saxlanmır; iki tabın klikləri tab ID-si olmadan çıxır. |
| PR-03 | Kod yolu və helper reproduksiyası ilə təsdiq; geniş browser regression tələb edir | `src/capture/debugger.ts:706`, `src/capture/frame-artifacts.ts:11` | İcazəli security origin-li `about:srcdoc` üçün `frameAccessUrl` işləyir, `io.allows(frame.url)` isə false-dur. Snapshot-un per-frame işlərində daha dar URL guard var. |
| PR-04 | Ardıcıllıq kodda təsdiq; məlumat itkisi ssenarisi ayrıca test edilməlidir | `src/capture/debugger.ts:315`, `src/capture/debugger.ts:333`, `src/capture/source-maps.ts:37` | Script/CSS-in oxunmasından əvvəl source map fetch gözlənilir; fetch 8 saniyəyə qədər gecikə bilər. Keçici mənbənin itməsi riski var. |
| PR-05 | Koddan təsdiqlənən miqyas məhdudiyyəti | `src/export/har.ts:314`, `src/export/warc.ts:47`, `src/storage/database.ts:281` | HAR metadata və stream qruplarını saxlayır; WARC asset Blob istinadlarını, assets iterator bütün açarları indeksləşdirir. Event/asset sayı böyüdükdə memory istifadəsi ayrıca həll tələb edir. |
| PR-06 | Koddan təsdiq | `src/entrypoints/export/main.ts:51` | File picker olmayan fallback bütün export chunk-larını RAM-a yığır; real cancellation idarəsi yoxdur, yalnız picker/stream-in verdiyi AbortError göstərilir. |
| PR-07 | Koddan təsdiq | `src/export/archive.ts:59` | ZIP kompressiyasızdır; məzmun bir neçə uyğunluq formatı/yolunda təkrarlanır. Unikal storage ölçüsü çıxış ölçüsünə bərabər deyil. |
| PR-08 | Koddan təsdiq | `src/storage/database.ts:153`, `src/capture/debugger.ts:230` | Bütün diagnostic kodları loss sayılır; uğurlu recovery də loss yolundan keçir. İstifadəçiyə göstərilən məna dəqiqləşməlidir. |
| PR-09 | Araşdırılmalı lifecycle ehtimalı | `src/capture/debugger.ts:828`, `src/entrypoints/background.ts:431` | Stop/drain müddətində qəbulun bağlanması və yeni gələn işlər ayrıca stress/recovery yoxlaması tələb edir. Hazırkı testlərin keçməsi sonsuz producer halını sübut etmir. |
| PR-10 | Koddan təsdiqlənən gizli tavanlar | `cli/io.ts:31`, `cli/assets.ts:15`, `cli/assets.ts:644` | 384 MiB bütöv inventar parse-i, 32 MiB parser input-u, 256 MiB analiz cəmi və 1000 asset seçimi capture limitlərini qaldırmaqla öz-özünə dəyişmir. |
| PR-11 | Koddan təsdiqlənən per-target konfiqurasiya | `src/capture/debugger.ts:241` | CDP buffer üçün sessiyanın 128 MiB limiti hər target-ə ötürülür. Faktiki browser RAM-i bütün target-lər üzrə ölçülməlidir. |

Bu tapıntılar bu işdə düzəldilməyib; hazırlanmış prompt onları həyata keçirəcək agent üçün başlanğıc siyahısına çevirir. Siyahı bütün repository qüsurlarının tam siyahısı kimi təqdim edilmir.

### Üç kiçik reproduksiya

Mövcud modullar Node + tsx və `fake-indexeddb` ilə yaddaş daxilində çağırıldı; real browser DB və istifadəçi capture məlumatına toxunulmadı.

```json
{"probe":"CLI tab provenance","inputTabs":[11,22],"outputInteractions":[{"record":1,"frame":0,"action":"click","tag":"button","name":"sample","state":null},{"record":2,"frame":0,"action":"click","tag":"button","name":"sample","state":null}]}
{"probe":"inherited frame gate","access":"https://prompt-review.invalid/","urlPassesSnapshotGuard":false}
{"probe":"small storage artifacts exhaust global file count","files":1000,"bytes":81780,"nextTabApiBodySaved":false,"losses":{"asset-budget":1}}
```

Üçüncü yoxlamada storage change formasına oxşar 1000 kiçik, fərqli JSON `saveAsset(... purpose: storage)` vasitəsilə saxlandı; sonra başqa tab üçün fərqli response body yazısı sınandı. Bu, file budget təsirinin reproduksiyasıdır, real native observer-in 1000 əməliyyatlıq browser stress testi deyil.

## Limitlərin artırılması barədə cavabın texniki əsası

128 MiB / 1000 fayl / 100 000 event Catcher-in öz sabitləridir. Brauzerin həmin rəqəmlərlə məcburi sessiya limiti yoxdur. Limitlər artırıla və sabit product tavanı kimi ləğv edilə bilər; bunun üçün diskə hissəli saxlama, bounded RAM, uyğun kvota icazəsi, recovery və streaming export birlikdə işləməlidir.

7 dekabr 2026-da aşağıdakı rəsmi səhifələr birbaşa HTTP ilə açılıb yoxlanıldı:

- [Chrome: Storage and cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies) — extension storage və web storage, quota/eviction, `unlimitedStorage`, persistence və extension/page origin fərqi.
- [Chrome: Permissions list](https://developer.chrome.com/docs/extensions/reference/permissions-list) — `unlimitedStorage` üçün `chrome.storage.local`, IndexedDB, Cache Storage və OPFS qeyd edilir.
- [Chrome: Debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger) — restricted domains və Chrome 125-dən flat sessions. CDP-nin mövcudluğu onun bütün əmrlərinin extension API-dən işləməsi demək deyil.
- [Chrome: Extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) — worker dayanması və bərpa üçün dizayn tələbi.
- [MDN: Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) — web-origin kvotaları, persistence və quota xətaları. Adi sayt kvotaları `unlimitedStorage`-li extension üçün olduğu kimi tətbiq edilmir.

`unlimitedStorage` fiziki disk, RAM, OS fayl sistemi və CDP/mesaj məhdudiyyətlərini sonsuz etmir. Bu səbəbdən prompt istifadəçinin istədiyi limitsiz sessiyanı “sabit event/file/byte tavanı olmadan, mövcud resurslar daxilində” kimi müəyyən edir.

## GitHub yoxlaması

Web search aləti HTTP 400 qaytardığı üçün araşdırma GitHub REST API, README və rəsmi sənədlərə birbaşa HTTP oxunuşu ilə davam etdirildi. 3 əlavə repository-search sorğusu və aşağıdakı namizədlərin cari metadata-sı yoxlandı. Namizədlərin mənbə kodu bu sessiyada bütöv audit edilmədi və heç biri inteqrasiya edilmədi; prompt implementasiya agentindən həmin yoxlama və real PoC-ni tələb edir.

| Repo | Yoxlanan commit / məlumat | Nəticə |
| --- | --- | --- |
| [rrweb](https://github.com/rrweb-io/rrweb) | `f992c038f96f9321c03ba6ae1b256a8a6cd238ee`; README; API MIT | Recorder/incremental snapshot namizədi; əvvəlki yerli araşdırma commit-indən fərqlidir |
| [Comlink](https://github.com/GoogleChromeLabs/comlink) | `114a4a6448a855a613f1cb9a7c89290606c003cf`; README; API Apache-2.0 | WebWorker RPC; MV3 kanallarına uyğunluğu ayrıca sübut olunmalıdır |
| [p-queue](https://github.com/sindresorhus/p-queue) | `7f272ab5ff2254c0dc2537b7977e88ede1cd55e8`; README; API MIT | Concurrency/abort; README timeout olduqda underlying task-ın signal-a reaksiya verməli olduğunu bildirir |
| [Spector.js](https://github.com/BabylonJS/Spector.js) | `755e6a7671e58424fcfda1270823a71e91de3553`; README; API MIT | WebGL frame/command və OffscreenCanvas istiqaməti |
| [webgpu_inspector](https://github.com/brendan-duncan/webgpu_inspector) | `8217806e2555a032b677f7d0061870246c8c6d89`; README; API MIT | WebGPU inspection; ayrıca aktivləşən ağır capture üçün namizəd |
| [MP4Box.js](https://github.com/gpac/mp4box.js) | `e1768874ec41cf585a67ef2147fcc46a0f46ff25`; README; API BSD-3-Clause | Progressive parsing və media metadata |
| [noble-hashes](https://github.com/paulmillr/noble-hashes) | `f07f548a7aa7a6d5242b76c36aea750761d54bdf`; README; API MIT | Böyük payload hashing üçün qiymətləndiriləcək namizəd |
| [protobuf.js](https://github.com/protobufjs/protobuf.js) | `798b4c942cca81a7ae0a2694f28ecd2985d386c9`; README; API `NOASSERTION` | Schema əsaslı offline analiz; release lisenziyası ayrıca oxunmalıdır |
| [Dexie](https://github.com/dexie/Dexie.js) | Repo API; Apache-2.0, archived false | Mövcud `idb`-ni dəyişmək üçün öz-özünə səbəb deyil |
| [warcio.js](https://github.com/webrecorder/warcio.js) | Repo API MIT; lokal notice-də package metadata Apache-2.0 və MIT mətni var | Dəqiq dependency release/license sənədləri əsas götürülməlidir |
| [wabt](https://github.com/WebAssembly/wabt) | Repo API Apache-2.0, archived false | Offline WASM analizi üçün namizəd |
| [SingleFile](https://github.com/gildas-lormeau/SingleFile), [ArchiveWeb.page](https://github.com/webrecorder/archiveweb.page), [wabac.js](https://github.com/webrecorder/wabac.js), [Browsertrix](https://github.com/webrecorder/browsertrix-crawler) | Repo API-lərində AGPL-3.0, archived false | Mövcud repo siyasətinə uyğun arxitektura istinadı; avtomatik kod köçürmə tövsiyəsi deyil |

Lisenziya sütunları API metadata müşahidəsidir, hüquqi uyğunluq rəyi deyil. Main prompt konkret tag/package LICENSE/NOTICE və transitive asılılıq yoxlamasını ayrıca tələb edir. README imkan təsviri işlək Catcher inteqrasiyasının sübutu hesab edilmir.

## Hazır nəticə

Agentə veriləcək tam tapşırıq: [CATCHER-MASTER-AGENT-PROMPT.md](CATCHER-MASTER-AGENT-PROMPT.md).

Prompt sabit sessiya limitlərinin aradan qaldırılmasını, bütün capture yollarının auditini, konkret başlanğıc tapıntılarını, GitHub namizədlərinin sübutlu seçimini, böyük sessiya/recovery testlərini və işlək paketlə təhvili tələb edir.
