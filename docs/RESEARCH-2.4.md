# Catcher 2.4.1: yeni araşdırma və tətbiq edilmiş nəticələr

4 dekabr 2026, Bakı vaxtı. GitHub REST API-də **18 yeni sorğu**, **370 fərqli namizəd**, onlardan **291 ədəd 0 ulduzlu repo** tapıldı. Bunlar mənbə auditi keçmiş 370 layihə deyil, seçim üçün axtarış nəticələridir. Yeni nəticələr [github-discovery-deep.json](github-discovery-deep.json), əvvəlki nəticələr [github-discovery.json](github-discovery.json) daxilindədir. İki araşdırmada birlikdə 36 sorğu, 617 fərqli namizəd və 454 ədəd 0 ulduzlu namizəd var.

Başlanğıcdakı **97 yerli repo** yenidən inventarlaşdırıldı, yeni tapılan **11 repo** da checkout edilərək əsas modulları qiymətləndirildi. Yekun: **108 repo, 273 əsas modul, avtomatik izlənmiş 2367 əlaqəli modul və 108 981 faylın inventarı**. Hər reponun fərdi qərarı, commit-i və modul yolları [108 sətirlik cədvəldə](research-repositories.md), kod izləri, SHA-256, package və test yolları [inventarda](research-inventory.json) var.

Bu rəqəmlər bütün faylların sətir-sətir əl ilə yoxlanılması demək deyil. Dərinlik əsas capture/storage/parser modullarının arxitektura müqayisəsi, Catcher kodu ilə tutuşdurma və üç yerli import addımına qədər avtomatik kontekst təhlilidir; repo başına ən çox 128 kontekst modulu izlənir. Xarici repoların kodu və test dəstləri işə salınmadı. GitHub sorğuları yenilənmə vaxtına görə sıralanır və hər sorğuda ən çox 40 nəticə saxlanır; axtarış bütün GitHub-ı əhatə etmir. Veb axtarış aləti xəta verdiyi üçün işləyən GitHub HTTPS REST axtarışı istifadə olundu.

## Ən güclü seçimlər və tətbiq

| Mənbə | Üstünlük | Catcher-də nəticə |
| --- | --- | --- |
| CDP + DevTools NetworkManager + Playwright/Puppeteer | Renderer və real header hadisələri müxtəlif kanallarda gəlir; request ID redirect boyunca təkrarlanır və target daxilində mənalıdır. | `capture/extra-headers.ts`, `capture/network.ts`, `export/http-headers.ts`: erkən/gec ExtraInfo, redirect sırası, excluded hop və target ID-si qorunur; HAR/WARC real başlıqları birləşdirir. |
| CDP Runtime + Console Capture-in descriptor yanaşması | Global/lexical vəziyyət HTML/storage-da olmaya bilər. JSON çevirməsi getter/toJSON işlədə və dövrləri itirə bilər. | `capture/runtime-state.ts`: global və lexical köklər, BigInt/Map/Set, obyekt qrafı, dövrlər və alias-lar. Getter, toJSON və store metodu çağırılmır. |
| CDP DOMDebugger + DOMSnapshot/AX | Düymənin DOM-u ilə callback-i müxtəlif məlumatdır. | `capture/listeners.ts`: window/document/shadow listener funksiyaları, passive/capture/once, `scriptId`, sətir/sütun, `backendNodeId` və target sessiyası; default context və icazəli snapshot node-ları ilə süzülür. |
| Media Catch + ModelHarbor | URL snapshot-a qədər revoke edilə və DOM-da heç işlənməyə bilər; Blob obyekti yaradılan anda əlçatandır. | `capture/native-observer.ts`: Blob istinadından original byte-lar oxunur; dərhal revoke edilmiş qeyri-DOM Blob da qalır. Tam URL artefaktda `originalUrl` ilə saxlanır. |
| Spector.js/Spector.gpu + Ispettore + WebGPU Inspector | Shader mətnləri dinamik yığıla bilər. | WebGL `shaderSource` və WebGPU `createShaderModule` zamanı literal GLSL/WGSL ayrı fayla çıxır. GPU command/texture/buffer replay daxil edilmir. |
| FrilLens | Müddət, büdcə, descriptor sahibliyi və avtomatik teardown. | Öz wrapper-i hələ üst qatda olduqda descriptor bərpa olunur; stop Blob oxunuşlarını tamamlayır; 30 saniyəlik lease debugger əlaqəsi itdikdə qalan hook-ları söndürür. |
| rrweb yanaşması, idb, zip.js, warcio və offline parserlər | Sabit node ID, atomik yazı, content hash-i, axınla ixrac və format təhlili artıq güclü bazadır. | Bu qatlar saxlanıldı, yeni artefaktlar mövcud storage/ZIP/HAR/WARC axınına qoşuldu. Runtime dependency əlavə olunmadı. |

Native API-lərlə ayrıca implementasiya yazılıb; xarici tətbiq kodu köçürülməyib. Ulduz sayı seçim həddi olmayıb: yeni checkout-ların səkkizi 0 ulduzludur. Lisenziya, seçim və inteqrasiya edilməmə səbəbləri hər repo üçün inventardadır; yeni repolar aşağıdakı mənbə cədvəlində də göstərilir.

## Brauzer sınağı ilə düzəldilən problemlər

CDP eyni JavaScript obyektinə fərqli remote handle-lar verə bilir. Təkcə `objectId` dövrü və alias-ı ayırmağa kifayət etmədi; bounded strict identity müqayisəsi əlavə olundu. `throwOnSideEffect` altında `arguments` ilə müqayisə Chromium 159-da rədd edilirdi; rest parametrli müqayisə ayrıca native CDP nümunəsində yoxlanaraq seçildi. Tətbiq obyektlərinə identifikator yazılmır.

İlkin debugger baryerində saxlanmış worker-də JavaScript icra etmək Chromium **159.0.8154.6** renderer-ini çökdürürdü. Hadisə axını `worker.js` yükləndikdən dərhal sonraya qədər ayrıldı. Network/Runtime/Debugger və child target izləməsi resume-dan əvvəl qurulur, native worker observer-i resume-dan sonra qoşulur. Köhnə API/WASM/storage/stream sınağı və yeni worker Blob/runtime yoxlaması keçir. Worker-in ən ilk Blob/shader yaratmaları bu sıralamada müşahidədən əvvəl baş verə bilər.

304 validation da yoxlanır: HAR representation statusu ilə `wireStatus`-u ayırır; WARC cached 200 məzmununu effektiv representation başlıqları və real byte-larla saxlayır. Cookie və ayrı Set-Cookie dəyərləri redirect-in düzgün addımına bağlanır.

## İxrac və hədlər

| Yol | Məzmun |
| --- | --- |
| `runtime/state/<hash>.json` | `CATCHER_RUNTIME_STATE_V1`: köklər, descriptor qrafı, tip marker-ləri, `$ref`, target/context və qismənlik. |
| `runtime/listeners/<hash>.json` | `CATCHER_EVENT_LISTENERS_V1`: callback, DOM/backend/script əlaqələri və sıfırdan başlayan sətir/sütun. |
| `runtime/shaders/*.glsl`, `*.wgsl` | Müşahidə edilmiş literal mənbələr. |
| `generated/<hash>.<ext>` | Canvas/data ilə yanaşı yeni Blob lifecycle byte-ları. |
| `inventory.json`, `artifacts.jsonl` | `http-headers` hadisələri, request ID əlaqəsi, tam Blob `originalUrl`-i, hash/provenance. |
| `network.har`, `archive.warc` | Real başlıqlar, 304 validation ilə cached representation-un ayrılması. |

Runtime: context başına 128 global və 128 lexical namizəd, 512 obyekt, 8192 property, 8 dərinlik, hesablanan mətn büdcəsi və 5 saniyə. Böyük array-lər əvvəlcədən məhdudlaşdırılır. CDP `getProperties` və listener API-lərində server tərəfdə pagination yoxdur; bütün brauzer cavabının ayrılmasına əvvəlcədən sərt ölçü həddi qoymaq mümkün deyil.

Native: fayl başına 1 MiB, observer başına 4 paralel Blob oxunuşu, oxunuş başına 4 saniyə, qəbul tərəfində sessiya üzrə 128 fayl / 8 MiB; sayğaclar extension worker-i bərpa olunanda saxlanır. Listener: 4096 qeyd, handler başına 65 536 simvol və ümumi mətn büdcəsi. ExtraInfo üçün birlikdə 8 MiB və zəncir başına 32 hop/queue mövqeyi var; atılmış payload-un mövqeyi qalır ki, sonrakı başlıq başqa hop-a sürüşməsin. Mövcud 1000 asset / 128 MiB session büdcəsi də qüvvədədir.

Server kodu və DB-si, açılmamış route-ların bütün vəziyyətləri, yüklənməmiş media, arbitrary WebRTC/DRM məzmunu extension-la avtomatik alınmır. Module/closure lexical mühitləri və tam heap dump yoxdur; proxy, getter və binary runtime view-larında explicit marker qalır. Listener cari qeydiyyatı göstərir, bütün gələcək framework callback-lərini deyil. Shader mənbəsi GPU replay deyil. Sessiyadan əvvəl revoke edilmiş Blob və worker resume-dan əvvəlki native yaratmalar əlçatmaz qala bilər. `complete:false`, marker-lər və `coverage.json` boşluqları göstərir.

## İşçi ağacındakı frame və diaqnostika əlavələri

Yekun işçi ağacına daxil olmuş frame dəyişiklikləri saxlanılıb 2.4.1 paketində birlikdə yoxlanıldı. `capture/frames.ts` Chromium-un bildirdiyi `securityOrigin`-ə əsasən irsi about:blank/about:srcdoc və blob sənədlərini ayırır, opaque/sandboxed və kənar frame-ləri süzür. DOM snapshot frame ID-si və URL-i frame tree ilə tutuşdurulur; stale naviqasiya metadatası rədd edilir. Resurs oxuma xətaları dəqiq URL, frame/target ID və browser mesajı ilə saxlanır; coverage təkrar cəhd sayını fərqli uğursuz URL sayından ayırır. Bu əlavələrin üç frame testi və bir resource/coverage testi cari 36 unit testə daxildir. Əlavə real MV3 frame sınağı inherited blank/srcdoc/nested/blob mətnlərinin DOM/MHTML-da qalmasını, opaque və foreign frame-lər əlavə ediləndən sonra MHTML-ın buraxılmasını və həmin frame mətnlərinin DOM-dan çıxarılmasını yoxlayır. Content-script mesajları da `sender.origin` ilə süzülür; opaque frame-in mətninin adi inventar qeydlərinə sızmaması eyni sınaqda təsdiqlənir. Yekun brauzer sınaqlarının sayı beşdir.

## Yoxlama

`npm run typecheck`: keçdi. `npm test`: **36/36**. Real unpacked MV3 Chromium sınaqları: **5/5**, Chrome **159.0.8154.6**, disposable profillərdə ardıcıl icra. `npm audit`: **0 zəiflik**. `npm run verify:release` paket/build, CRC, versiya, mənbə fingerprint-i və hər iki verification hesabatının uyğunluğunu yoxlayır. Yekun audit [ayrıca hesabatdadır](AUDIT-2026-12-04.md).

Yeni runtime sınağı extension-dan ZIP endirib yenidən oxuyur: global/lexical vəziyyət, Map/Set/BigInt, dövr və alias; getter/toJSON/proxy sayğaclarının sıfır qalması; qapalı shadow/window/button listener-ləri; excluded-frame sentinel-lərinin çıxarılması; revoke edilmiş qeyri-DOM Blob; real software WebGL shader; redirect Cookie və iki Set-Cookie; 304 validation və cached WARC body-ları. WGSL saxta GPUDevice ilə unit sınağında yoxlanıb; real WebGPU hardware sınağı aparılmayıb.

Unit sınaqları ExtraInfo yarışmasını, excluded/cached hop-ları, target ayrılmasını, aggregate budget zamanı mövqelərin qorunmasını, native return/exception davranışını, getter-in təkrar çağırılmamasını, inherited toJSON-dan yayınmanı, descriptor sahibliyini və lease bitməsini yoxlayır. Əvvəlki dərin sınaq 15 HTTP exchange, OPFS/IDB/cache/stream/source-map/WASM ilə worker global vəziyyətini və onun dərhal revoke etdiyi Blob byte-larını yoxlayır.

Paket və hash [verification.json](verification.json) daxilindədir: `dist/catcher-2.4.1-chrome.zip`.

```powershell
python scripts/search_github.py --deep docs/github-discovery-deep.json
python scripts/search_github.py --gaps docs/github-discovery-deep.json
python scripts/audit_research.py C:\Users\Acer\Desktop\catcher-research-repos docs
npm run typecheck
npm test
npm run test:browser
npm run zip
```

## Yeni checkout-ların konkret mənbələri

| Repo / ulduz | Baxılan commit və əsas kod | Qərar |
| --- | --- | --- |
| [ai-ecoverse/slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp) / 0 | [crates/playwright-cli/src/snapshot.rs @ 3391aa10fd27](https://github.com/ai-ecoverse/slicc-cdp/blob/3391aa10fd27f9d09a7c07ed5023d949a2aacdeb/crates/playwright-cli/src/snapshot.rs) | Apache-2.0 reference; native chrome.debugger remains transport; target session identity added to runtime/listener/DOM artifacts; no external browser server or CLI bundled |
| [brendan-duncan/webgpu_inspector](https://github.com/brendan-duncan/webgpu_inspector) / 382 | [src/webgpu_inspector.js @ 8217806e2555](https://github.com/brendan-duncan/webgpu_inspector/blob/8217806e2555a032b677f7d0061870246c8c6d89/src/webgpu_inspector.js) | MIT reference; bounded source-only GPU observer and worker integration; replay and arbitrary GPU buffer readback not bundled |
| [DiscoSecurity/console-capture](https://github.com/DiscoSecurity/console-capture) / 0 | [inject.js @ b401ad9e99f4](https://github.com/DiscoSecurity/console-capture/blob/b401ad9e99f4842359d0a70d0a4991298d9af52d/inject.js) | MIT reference; independent CDP graph captures globals/lexicals without getter/toJSON/store calls; secret scanning and taint hooks not included |
| [FrilLab/frillens](https://github.com/FrilLab/frillens) / 0 | [lib/shaders/devtools.ts @ 956ad2277f46](https://github.com/FrilLab/frillens/blob/956ad2277f46a7b115f4fc1c874afe53138a4974538feb735bb2b690ec4399cb/lib/shaders/devtools.ts) | MIT reference; independent source observation with an expiring lease and exact descriptor restoration; no reconstructed/sanitized assets substituted for originals |
| [joweyboy12-design/website-replicator](https://github.com/joweyboy12-design/website-replicator) / 0 | [replicator/capture.py @ 3b172c166295](https://github.com/joweyboy12-design/website-replicator/blob/3b172c16629512b82b98038b7ca8fe711d906acb/replicator/capture.py) | No explicit license; code not copied; changing Range/conditional requests, tracker responses and automatic clicks would alter observed behavior; preserve native traffic and query versions |
| [Jozefpodlecki/media-catch](https://github.com/Jozefpodlecki/media-catch) / 0 | [src/injected/blob-hook.ts @ 5178e95ab2b5](https://github.com/Jozefpodlecki/media-catch/blob/5178e95ab2b5e7138d805bde182e12b3f8148d36/src/injected/blob-hook.ts) | MIT declared in package.json; independent CDP binding observer reads Blob objects and drains pending reads; no application code copied |
| [markruler/hoardini](https://github.com/markruler/hoardini) / 0 | [src/content/mse-hook.js @ 9bf7af2e2788](https://github.com/markruler/hoardini/blob/9bf7af2e2788eed1d9d983368692d69be8d7be0e/src/content/mse-hook.js) | MIT reference; MediaSource blob is not a Blob file; keep observed HTTP fragments; no playback acceleration/remux pipeline |
| [sebavan/Spector.gpu](https://github.com/sebavan/Spector.gpu) / 1 | [src/core/capture/captureSession.ts @ 51b7339c6107](https://github.com/sebavan/Spector.gpu/blob/51b7339c6107b722690d0222a4a4a8a9996debab/src/core/capture/captureSession.ts) | MIT reference; independent literal WGSL observer, no GPU commands/textures/replay dependency |
| [udaybhan-0612/UI-CLONER-AI-EXTENSION](https://github.com/udaybhan-0612/UI-CLONER-AI-EXTENSION) / 0 | [ui-cloner-ai/content.js @ 2042229d1bd2](https://github.com/udaybhan-0612/UI-CLONER-AI-EXTENSION/blob/2042229d1bd295f839efc23de5796fca17180ba6/ui-cloner-ai/content.js) | No explicit license; code not copied; original DOM/CSS/AX and runtime evidence are retained instead of heuristic generated React |
| [velvetfrustum/ispettore](https://github.com/velvetfrustum/ispettore) / 2 | [src/backend/webgpu/capture/installWebGpuCapture.js @ 14598b983a0f](https://github.com/velvetfrustum/ispettore/blob/14598b983a0f99a1c7807bc5589a61d41ba6dd90/src/backend/webgpu/capture/installWebGpuCapture.js) | Apache-2.0 reference; independent GLSL/WGSL source capture and conditional descriptor restoration |
| [vikaskoppineedi/sessionlens](https://github.com/vikaskoppineedi/sessionlens) / 0 | [extension/background.js @ 723c88289f9a](https://github.com/vikaskoppineedi/sessionlens/blob/723c88289f9ac4d03cc789a8b83fe35730fe2627/extension/background.js) | MIT reference; OS packet capture, TLS keylog and macOS orchestration cannot run in MV3; real browser ExtraInfo headers are retained |

Mövcud əsas repolarda əlavə baxılan mənbələr:

- [ChromeDevTools--devtools-frontend: front_end/core/sdk/NetworkManager.ts](https://github.com/ChromeDevTools/devtools-frontend/blob/6d1886f3afcd891f50ed8e7e8065a46895380014/front_end/core/sdk/NetworkManager.ts)

- [ChromeDevTools--devtools-frontend: front_end/core/sdk/DOMDebuggerModel.ts](https://github.com/ChromeDevTools/devtools-frontend/blob/6d1886f3afcd891f50ed8e7e8065a46895380014/front_end/core/sdk/DOMDebuggerModel.ts)

- [ChromeDevTools--devtools-protocol: pdl/domains/DOMDebugger.pdl](https://github.com/ChromeDevTools/devtools-protocol/blob/3df8ed24be935a2edd041acbf521cc51e0e0465e/pdl/domains/DOMDebugger.pdl)

- [ChromeDevTools--devtools-protocol: json/js_protocol.json](https://github.com/ChromeDevTools/devtools-protocol/blob/3df8ed24be935a2edd041acbf521cc51e0e0465e/json/js_protocol.json)

- [microsoft--playwright: packages/playwright-core/src/server/chromium/crNetworkManager.ts](https://github.com/microsoft/playwright/blob/60051902e020665048f957240d971b800924ce46/packages/playwright-core/src/server/chromium/crNetworkManager.ts)
