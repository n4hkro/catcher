# 97 repo üzrə arxitektura və tətbiq qərarları

2.4 yeniləməsi: bütün 108 checkout-un cari qərarları [repo cədvəlində](research-repositories.md), yeni 11 repo və tətbiqlər [2.4 hesabatında](RESEARCH-2.4.md) verilir. Aşağıdakı qiymətləndirmə 2.2/2.3 bazasının tarixçəsidir.

3 dekabr 2026 · Catcher 2.3. Məqsəd brauzerə çatmış sayt məzmununu, frontend kodunu, resursları, məlumatı və vəziyyət tarixçəsini mümkün qədər bütöv çıxarmaqdır. Qiymətləndirmə yerli checkout-lara aiddir. Commit-lər, əsas modullar, mənbə izləri, iki import addımına qədər avtomatik izlənmiş modullar, package asılılıqları və test inventarı [maşınla oxunan hesabatdadır](research-inventory.json). [Əsas modul cədvəli](research-repositories.md) hər repoda baxılan yolları göstərir.

Bu, bütün 97 repo üçün məqsədə uyğunluq və seçilmiş modulların arxitektura təhlilidir. Bütün monorepo sətirlərinin, commit tarixçələrinin və tranzitiv asılılıqların əl ilə yoxlanması deyil. Əlaqəli modulların import analizi avtomatikdir. Xarici repoların test dəstləri işə salınmayıb; tətbiq edilən davranış Catcher-in unit və həqiqi Chromium extension sınaqları ilə yoxlanır. Fayl/sətir sayı keyfiyyət və ya tam audit göstəricisi sayılmır.

Yeni 12 repo və 2.3 tətbiqləri ayrıca [mənbə keçidləri, lisenziya qərarları və sınaq nəticələri ilə](RESEARCH-2026-12-03.md) qiymətləndirilib. GitHub üzrə 271 namizədin 182-si 0 ulduzludur. Aşağıdakı əsas qərarlar ilkin 85 reponu da əhatə edir; yeni 12 reponun fərdi qərarları həmin əlavədə və ümumi 97 sətirlik cədvəldədir.

## Ən güclü seçimlər

| Prioritet | Seçim | Niyə bu məqsəd üçün seçilir | Catcher-də nəticə |
| --- | --- | --- | --- |
| 1 | Chrome DevTools Protocol + Playwright sessiya modeli | Fetch hook-dan daha geniş müşahidə: document, media, binar body, OOPIF, worker, layout və brauzerin semantik ağacı | `capture/debugger.ts`, `capture/network.ts`, `capture/resources.ts`; URL/body versiyası, frame və target ID ayrılması |
| 2 | idb + IndexedDB transaction/cursor qaydaları | Sadə JSON çevirməsi Date, BigInt, Map, Set, Blob və dövri istinadları itirir; asinxron Blob oxumaq cursor tranzaksiyasını vaxtından əvvəl bağlaya bilər | `capture/page-state.ts`; readonly cursor, əvvəl transaction tamamlanması, sonra Blob byte-ları; tipli qeydlər, saylar və qismənlik bayraqları |
| 3 | Workbox-un cache key və Vary semantikası + CDP CacheStorage | Cache siyahısı PWA-nın offline kodunu və dataset-ini vermir; yalnız URL ilə uyğunlaşdırmaq dil/variant cavablarını qarışdıra bilər | `requestHeaders` ilə cached response oxunuşu, səhifələmə və məzmun hash-i; sayta yeni sorğu göndərilmir |
| 4 | rrweb-in node mirror, mutasiya sırası və root lifecycle modeli | Tam snapshot-lar arasındakı qısaömürlü DOM dəyişiklikləri ayrıca saxlanmalıdır | Mövcud collector qorunur; sabit node ID, add/update/remove, açıq shadow kökləri və snapshot-lar |
| 5 | zip.js + warcio.js + DevTools HAR modeli | Bir nəhəng JSON və yalnız screenshot sonrakı bərpa/analiz üçün kifayət etmir | Axınla ZIP/HAR/WARC, məzmun hash-ləri, `site/files`, URL/versiya manifesti, ayrıca `storage/` |
| 6 | Babel + es-module-lexer + CSS Tree + source maps + Readability | Toplanmış byte-lardan kod, import, CSS resursu və məqalə mənasını sayt kodunu işə salmadan çıxarmaq mümkündür | Mövcud offline parserlər saxlanır; frontend təhlili capture-dan ayrı işləyir |

## Toplama, arxiv və brauzer infrastrukturu

| Repo | Güclü mexanizm və təhlil | Sərhəd və tətbiq qərarı |
| --- | --- | --- |
| ChromeDevTools--devtools-protocol | Network lifecycle ilə body retrieval ayrılır; request ID yalnız target sessiyası daxilində mənalıdır. Page resource tree artıq yüklənmiş resursları da göstərə bilir. | Əsas seçimdir. Yeni və əvvəlcədən yüklənmiş byte-lar fərqli provenance ilə saxlanır; keçmiş HTTP tarixçəsi uydurulmur. CacheStorage, cookie, DOMSnapshot, AX və worker sessiyaları da istifadə edilir. |
| ChromeDevTools--devtools-frontend | HAR writer məzmun əldə edilməsini, encoding-i və request vaxtına görə sıralamanı ayrıca işləyir. HAR entry ilə resursun özü fərqli obyektlərdir. | Bütün DevTools UI-si dependency kimi gətirilmir. HAR semantikası tətbiq olunur; bütün sessiyanı bir JSON sətrinə yığmayan ixrac saxlanır. |
| microsoft--playwright | Chromium network manager bir neçə sessiyanın hadisələrini birləşdirir, worker/frame əlaqəsini və detach zamanı request-ləri izləyir. | Runtime-a Playwright yüklənmir. Target modeli istinad və real extension sınaqları üçün istifadə edilir; page, iframe və dedicated worker müşahidəsi ayrılır. |
| GoogleChrome--chrome-extensions-samples | Rəsmi nümunələr debugger attach, screenshot və DevTools girişinin MV3-də harada işlədiyini göstərir. | Böyük framework əvəzinə native extension API-ləri tətbiq edilir. Sessiya seçilmiş tabla məhdudlaşır; debugger yalnız dərin rejimdə bağlanır. |
| GoogleChrome--lighthouse | Network recorder redirect və başlanma/bitmə hadisələrini əlaqələndirir; body oxunuşunun gecikməsi və timeout ayrıca problemdir. | Audit mühərriki bundle-a əlavə edilmir. Bounded body oxunuşu və qismən capture statusu üçün istinaddır. |
| GoogleChrome--workbox | Precache controller URL ilə faktiki cache key-i ayırır; strategy handler Vary və request header-lərini nəzərə alır. | Saytın service worker-i dəyişdirilmir. Mövcud cache məzmunu CDP ilə səhifələnərək və orijinal request header-ləri ilə oxunur. |
| webrecorder--archiveweb.page | Recorder body, redirect, frame sessiyası və arxiv lifecycle-ını birlikdə həll edir. | Güclü arxitektura istinadıdır. AGPL tətbiq kodu köçürülməyib; native CDP ilə ayrıca implementation var. Tam Webrecorder replay-i iddia edilmir. |
| webrecorder--wabac.js | Replay üçün HTML/CSS/JS URL rewrite, archive lookup və virtual origin davranışı lazımdır. Sadəcə faylları saxlamaq kifayət etmir. | Replay mühərriki dependency deyil. `site/` çıxışı orijinal representation-ları saxlayır; `README.txt` və manifest URL-lərin dəyişdirilmədiyini izah edir. |
| webrecorder--warcio.js | WARC record framing, HTTP request/response, payload/block digest və async iterator əsasında serializasiya verir. | Mövcud Apache-2.0 dependency saxlanır. Əsl HTTP record-ları və əlavə resurs record-ları fərqləndirilir; browser-decoded header-lər uyğunlaşdırılır. |
| webrecorder--specs | WACZ yalnız WARC olan ZIP deyil: package metadata, page siyahısı, CDX index və digest əlaqələri tələb olunur. | Hazırkı paketə əsassız WACZ etiketi verilmir. ZIP/HAR/WARC çıxışı saxlanır; ayrıca WACZ/replay layihəsi bu işin nəticəsi sayılmır. |
| gildas-lormeau--single-file-core | Sənəd, CSS, font, image və iframe serializasiyası yüksək vizual uyğunluğa yönəlib; hook və hazırlıq mərhələləri genişdir. | Bütün mühərrik inteqrasiya edilmir. Native MHTML, DOM snapshot və PNG istifadə olunur; açılmamış tətbiq vəziyyətləri tam saxlanmış sayılmır. |
| gildas-lormeau--zip.js | WritableStream və incremental ZIP yazısı böyük ixracda backpressure saxlamağa imkan verir. | Əsas runtime dependency saxlanır. `site/files` və `storage/` eyni stream-ə yazılır; URL-dən gələn yollar portativləşdirilir. |
| jakearchibald--idb | Request Promise-i ilə transaction completion fərqlidir; cursor continuation yeni nəticəni gözləyir. Arada uyğun olmayan await transaction-ı bağlaya bilər. | Mövcud DB dəyişdirilmir. Sayt IndexedDB-si readonly oxunur; Blob-lar cursor tranzaksiyalarından sonra serializasiya olunur. |
| dexie--Dexie.js | Cədvəl wrapper-i və transaction zonaları mürəkkəb app DB-ləri üçün yaxşı abstraksiyadır. | Catcher storage qatını dəyişməyə əlavə qazanc yoxdur. Saytın hansı wrapper-dən istifadə etməsindən asılı olmayaraq native IndexedDB oxunur. |
| boniaditya--WebArchive-Pilot | `pageCapture` üzərində yüngül MHTML/webarchive paketlənməsi və capture tamamlanması modeli var. | Sadə səhifə arxivi üçün istinaddır. Əsas repoda aydın license declaration görünməyən kod köçürülmür; native API implementation saxlanır. |
| goddivor--show-xhr-url | webRequest lifecycle, upload metadata və yazıların birləşdirilməsi faydalıdır; replay funksiyası capture-dan ayrıdır. | Müşahidə məntiqi müqayisə edilir. Sayta mutasiya edə bilən replay əmrləri Catcher-ə əlavə edilmir; body üçün CDP əsas mənbədir. |
| shogo452--netsnap | DevTools HAR request seçimi, content mapping və screenshot bir yerdədir. | DevTools açıq olmasından asılılıq ümumi capture üçün məhduddur. Mövcud DevTools fallback-i və ayrıca dərin debugger rejimi saxlanır. |
| orkhust--catcher | Tipli collector, batch acknowledgement, origin qaydaları və atomik saxlama artıq uyğun bazadır. | Başqa arxitektura ilə əvəz edilmir. İşçi qovluqdakı əvvəlki dəyişikliklər qorunur; təkmilləşdirmələr həmin bazaya əlavə edilir. |
| wxt-dev--wxt | Entry discovery, isolated-world content script wrapper-i və manifest generation build vaxtında həll edilir. | Mövcud extension framework saxlanır. Yeni browser capture modulları background paketinə daxil edilir; səhifəyə offline parserlər yüklənmir. |
| vitejs--vite | Import analysis və build manifest chunk-lar, dinamik import-lar və resurs əlaqələrini göstərir. | Saytın build serverinə giriş tələb edilmir. Brauzerə çatmış bundle, worker və stylesheet mənbələri saxlanır; build manifest yalnız təqdim olunubsa əldə edilə bilər. |

## DOM, semantika, framework və performans

| Repo | Güclü mexanizm və təhlil | Sərhəd və tətbiq qərarı |
| --- | --- | --- |
| rrweb-io--rrweb | Mutation buffer, mirror ID və shadow root manager dəyişiklikləri tam snapshot-larla əlaqələndirir; root listener-ləri ayrılarkən təmizlənir. | Mövcud collector bu modeli izləyir. Replay player və prototype patch-lərin hamısı gətirilmir; qapalı shadow məzmunu snapshot anında CDP-dən gəlir. |
| eps1lon--dom-accessibility-api | Accessible name/description HTML mətnindən fərqlənir; `aria-labelledby` əlaqəsi, gizli etiket və implicit rol qaydaları vacibdir. | Mövcud dependency saxlanır. Brauzerin öz AX snapshot-u əlavə sübut verir; yalnız ikonlu düymə mətnsiz sayılmır. |
| antonmedv--finder | Atribut/ID/class namizədləri qiymətləndirilir, unikallıq yoxlanır, axtarış timeout və path sayına görə dayandırılır. | Selector qurmaq məzmun əldə edilməsini artırmır. Runtime-a əlavə edilmir; sabit node identifikatorları və semantik adlar saxlanır. |
| dequelabs--axe-core | Cədvəli grid-ə çevirmə rowspan/colspan və header əlaqələrini sadə `querySelectorAll` sayından düzgün ayırır. | Tam accessibility audit mühərriki əlavə edilmir. Table/grid metadata istinadıdır; virtual dataset-in DOM-da olmayan sətirləri əldə edilmiş sayılmır. |
| focus-trap--tabbable | Focusable və tabbable fərqi, inert və shadow traversal nəzərə alınır. | Mövcud kiçik collector dependency saxlanır. Focus metadata-sı elementin görünən mətnindən ayrıca yazılır. |
| oddbird--popover-polyfill | Popover top layer, invoker və focus qaydalarını modelləşdirir; açıq/gizli vəziyyət sadə CSS visibility deyil. | Sayta polyfill inject edilmir. Mövcud native popover state və toggle hadisələri müşahidə olunur. |
| eclipsesource--jsonforms | JSON schema ilə UI schema-nın sahə, constraint və renderer əlaqəsini verir. | Görünən formadan tam backend schema çıxarmaq mümkün deyil. Kitabxana əlavə edilmir; təqdim olunmuş schema cavabı adi resurs kimi saxlanır. |
| react--react | DevTools hook/fiber renderer komponent ağacı və state metadatasına giriş verə bilir. | Daxili API və build variantları fərqlənir. Universal capture React internals-a bağlanmır; DOM, ağac vəziyyəti, frontend kodu və API byte-ları toplanır. |
| vuejs--devtools | Hook install/normalize application və component lifecycle hadisələrini vahid axına gətirir. | DevTools hook-u hər production saytında mövcud deyil. Framework-ə bağlı injection əlavə olunmur; ümumi capture işləməyə davam edir. |
| remix-run--react-router | History ilə route loader/action lifecycle fərqlidir; route keçidi document reload olmadan API trafiki yarada bilər. | Router internal obyektləri dəyişdirilmir. `webNavigation` və müşahidə olunmuş API cavabları SPA tarixçəsini saxlayır. |
| GoogleChrome--web-vitals | CLS/INP/LCP observer-ləri metric lifecycle və sonrakı dəyişiklikləri izləyir. | Mövcud dependency saxlanır. Metric konkret sessiyanın müşahidəsidir; screenshot və şəbəkə əhatəsinin əvəzi deyil. |
| nicjansma--resourcetiming-compression.js | Resource Timing sahələrini təkrarlanan resurslar üçün kompakt kodlayır və bərpa edir. | Typed timing-lər artıq saxlanır. Əlavə codec tətbiq edilmir; hər eyni URL yüklənməsi ayrıca occurrence kimi qalır. |
| open-telemetry--opentelemetry-js-contrib | Instrumentation document load və fetch/XHR span-larını, context və timing-i əlaqələndirir. | Saytın request funksiyalarını əlavə patch etmək tələb olunmur. CDP müşahidəsi əsasdır; telemetry exporter və xaricə göndəriş yoxdur. |
| w3c--resource-timing | Transfer/encoded/decoded ölçüləri və cross-origin timing access eyni anlayış deyil; sıfır ölçü həmişə boş body demək deyil. | Standart semantikası qorunur. Mövcud timing qeydləri body capture statusundan ayrıca saxlanır. |
| w3c--csswg-drafts | CSSOM, constructed stylesheet və shadow encapsulation qaydaları HTML serializasiyasının nəyi itirə biləcəyini göstərir. | Spesifikasiya runtime dependency deyil. CSSOM mənbələri və seçilmiş computed style-lar CDP snapshot-ları ilə alınır. |

## Frontend kodu, sxemlər və strukturlaşdırılmış məzmun

| Repo | Güclü mexanizm və təhlil | Sərhəd və tətbiq qərarı |
| --- | --- | --- |
| babel--babel | Parser proqramı icra etmədən AST, literal və mənbə mövqelərini verir; regex-dən daha düzgün sintaksis bölgüsü yaradır. | Mövcud offline parser saxlanır. Literal endpoint yalnız namizəddir; işlək route və ya server mənbə kodu hesab edilmir. |
| guybedford--es-module-lexer | Yüngül lexer static/dynamic import və export sərhədlərini tapır; tam transform pipeline tələb etmir. | Mövcud offline dependency saxlanır. Dinamik hesablanan import-un bütün mümkün nəticələri iddia edilmir. |
| guybedford--es-module-shims | Import map scopes və parent URL resolution bare specifier-lərin mənasını müəyyən edir. | Sayta module shim əlavə edilmir. Mövcud import map və faktiki yüklənmiş modul mənbələri saxlanır; URL rewrite replay işidir. |
| jridgewell--sourcemaps | Trace mapping generated mövqeləri original source-larla əlaqələndirir; `sourcesContent` varsa orijinal mətn mövcuddur. | Mövcud offline parser saxlanır. Map-ın özü byte olaraq qalır; çatdırılmamış source faylları əldə edilmiş sayılmır. |
| csstree--csstree | CSS AST URL, at-rule, declaration və selector-u sintaktik olaraq ayırır; minified CSS-də də işləyə bilir. | Mövcud offline dependency saxlanır. Original CSS dəyişdirilmir; CSSOM ilə şəbəkə CSS-i ayrıca representation ola bilər. |
| projectwallace--css-analyzer | Opt-in collector-lar specificity, font və design token statistikasını birləşdirir. | Resurs toplamaq üçün ayrıca böyük analiz qatı lazım deyil. Mövcud CSS Tree əsasında inventar saxlanır; əlavə statistikalar sonrakı offline işdir. |
| svg--svgo | SVG AST və reference graph ikonun gradient, mask və filter əlaqəsini anlamağa yarayır. | Optimizer capture zamanı tətbiq edilmir: ID və geometry dəyişiklikləri original faylı dəyişərdi. SVG byte-ları qorunur. |
| inikulin--parse5 | Standards-based tree construction və serialization malformed HTML-i DOM qaydalarına uyğun bərpa edir. | jsdom-un mövcud dolayı dependency-sidir. Browser DOM snapshot-u ilə source HTML eyniləşdirilmir. |
| jsdom--jsdom | Offline HTML/XML document modeli Readability və DOM sorğularına şərait yaradır. Resource loader ayrıca idarə edilir. | Mövcud offline parser istifadə olunur; script icrası aktiv edilmir. Saxlanmış HTML-i analiz etmək üçün sayt yenidən açılmır. |
| mozilla--readability | Klon DOM üzərində məqalə seçimi, başlıq/byline və əsas mətn çıxarır. | Mövcud parser saxlanır. Məqalə çıxışı törəmədir; tam DOM və xam HTML ayrıca qalır. |
| scrapinghub--extruct | JSON-LD, Microdata, RDFa və OpenGraph üçün formatlara uyğun extraction yolları var. | Python runtime extension-a daxil edilmir. DOM/HTML daxilindəki ilkin struktur saxlanır; collector-un mövcud structured-data inventarı qorunur. |
| webcomponents--custom-elements-manifest | Manifest custom element properties, events, slots və CSS parts üçün statik müqavilədir. | Manifest-in saytda olması zəmanətli deyil. Yüklənərsə JSON kimi saxlanır; yalnız DOM-dan bütün component API-si uydurulmur. |
| i18next--i18next | Resource store locale/namespace/key əlaqəsini, backend connector çatdırılmanı idarə edir. | Runtime i18next store-u patch edilmir. Gəlmiş kataloqlar saxlanır; serverdəki bütün dillər çıxarılmış hesab edilmir. |
| formatjs--formatjs | ICU parser plural/select arqumentlərini və format mesajının sintaksisini ayırır. | Optional offline namizəddir. Sadə görünən mətn bütün plural variantlarını və translation key-ləri təsdiqləmir. |
| graphql--graphql-js | GraphQL parser operation, fragment və selection set quruluşunu dəqiq ayırır. | Mövcud offline parser saxlanır. Captured query schema introspection və ya tam server schema demək deyil. |
| APIDevTools--swagger-parser | OpenAPI/Swagger validation və external `$ref` resolution API müqaviləsini birləşdirir. | Avtomatik external reference fetch passiv capture-a əlavə edilmir. Captured spec saxlanır; resolution ayrıca offline seçim olmalıdır. |
| open-circle--valibot | Strict object/variant schema-lar trust boundary-də gözlənilməyən sahələri və hədsiz payload-ları yoxlayır; seçilən funksiyalar bundle-a girir. | Mövcud protocol validator saxlanır; yeni asset purpose-ları eyni sxemə əlavə edilir. |
| colinhacks--zod | Runtime parse və böyük schema ekosistemi eyni validation ehtiyacını ödəyir. | İkinci validator gətirmək eyni boundary-ni iki modelə bölərdi. Valibot saxlanır; Zod dependency deyil. |
| WebAssembly--wabt | Binary reader/WAT writer WASM import/export və təlimatlarını statik oxuya bilər. | Native/WASM toolchain extension-a daxil edilmir. CDP mövcud runtime WASM bytecode-unu saxlayır; disassembly ayrıca offline mərhələdir. |
| httpwg--http-core | Representation ilə wire encoding, response status və partial range semantikası ayrılır. | Browser-decoded body-lər orijinal sıxılmış trafik adlandırılmır. HAR/WARC encoding və uzunluq başlıqları saxlanmış byte-lara uyğunlaşdırılır. |

## Axınlar, binar protokollar və saytın dataset-ləri

| Repo | Güclü mexanizm və təhlil | Sərhəd və tətbiq qərarı |
| --- | --- | --- |
| rexxars--eventsource-parser | Chunk sərhədi sətrə uyğun gəlməyə bilər; parser event adı, ID, multiline data və retry-ni ayrıca toplayır. | Canlı SSE üçün CDP hadisələri əsasdır; named event və ID saxlanır. Offline chunk parser runtime-a əlavə edilmir. |
| socketio--socket.io | Engine.IO transport framing ilə Socket.IO event/namespace/ACK və binary attachment ardıcıllığı ayrıdır. | Əvvəl xam frame-lər qorunur. Generic WebSocket trafikinin hamısı Socket.IO kimi yozulmur; decoding optional offline işdir. |
| maraisr--meros | Multipart boundary byte chunk-lar arasında bölünə bilər; hissələr stateful oxunur. | Əsas nəticə xam multipart body-dir. Ayrı-ayrı hissələrin faktiki şəbəkə gəliş vaxtı sonradan təxmin edilmir. |
| grpc--grpc-web | gRPC-Web data və trailer frame-ləri, uzunluq prefiksi və base64 transport stream-i ayrı işlənir. | Binary body saxlanır. Protobuf schema olmadan mesaj field-lərinin mənası uydurulmur; parser optional offline namizəddir. |
| kriszyp--cbor-x | CBOR tag və record extension-ləri structured binary cavablarını sürətli decode edir; bəzi optimizasiya yollarında dinamik funksiya qurulur. | MV3 worker-ə əlavə edilmir. Məlum MIME/schema ilə məhdud offline decoder namizədidir; xam byte-lar saxlanır. |
| msgpack--msgpack-javascript | Typed decoder extension code-ları və ardıcıl obyektlər üçün stream decoding təqdim edir. | Mövcud offline parser saxlanır. Tanınmayan extension-in semantikası təsdiqlənmiş sayılmır. |
| apache--arrow-js | IPC reader schema, record batch və columnar type məlumatını dataset-dən ayrı təqdim edir. | Mövcud offline dependency saxlanır. DOM-da görünən sətirlərlə Arrow batch sətirlərinin sayı ayrıca ölçülür. |
| hyparam--hyparquet | Footer, row group və column metadata partial/random-access oxunuşa imkan verir. | Mövcud offline parser saxlanır. Footer çatmırsa ümumi dataset sayı uydurulmur; parser üçün sayt serverindən gizli range fetch edilmir. |
| PapaParse--PapaParse | Dırnaq içində delimiter/newline və malformed row diaqnostikası sadə split-dən üstündür. | Mövcud offline dependency saxlanır. CSV original byte-ları və parse nəticəsi ayrılır. |
| ekalinin--sitemap.js | Streaming sitemap və sitemap-index parser URL ilə başqa sitemap istinadlarını ayırır. | Müşahidə olunmuş sitemap saxlanır. Link siyahısı bütün səhifələrin məzmununun əldə edildiyi mənasına gəlmir; avtomatik crawler əlavə olunmur. |
| rbren--rss-parser | Atom/RSS field xəritəsi və XML parseString lokal feed-i strukturlaşdırır; parseURL ayrıca şəbəkə yoludur. | Saxlanmış XML üçün offline namizəddir. Extension feed linklərini avtomatik gəzmədən original cavabı qoruyur. |
| kewisch--ical.js | iCalendar component/timezone/recurrence qaydaları mətn tarixlərindən daha zəngindir. | Offline namizəddir. Sonsuz RRULE bütün gələcək event instance-larına açılmır; original ICS saxlanır. |

## Şəkil, xəritə, media və sənədlər

| Repo | Güclü mexanizm və təhlil | Sərhəd və tətbiq qərarı |
| --- | --- | --- |
| sindresorhus--file-type | Magic byte detection URL suffix və HTTP MIME-dən müstəqil fayl növü sübutu verir. | Mövcud offline parser saxlanır. Mətn formatlarını hər zaman müəyyən etmədiyi nəzərə alınır; MIME, suffix və signature ayrıdır. |
| lovell--sharp | Native decoder şəkil ölçüsü, frame, ICC və rəng metadata-sını geniş formatlarda oxuyur. | Native Node module browser worker-ə gətirilmir. Əldə edilmiş original şəkillər üçün ayrıca offline namizəddir. |
| mapbox--pixelmatch | Eyni ölçülü raw pixel array-lərində perceptual fərq və antialias handling verir. | Screenshot-lar qorunur. Viewport/DPR uyğun olmayan şəkillərdən layout dəyişikliyi hökmü çıxarılmır; müqayisə offline işdir. |
| naptha--tesseract.js | Worker və traineddata ilə screenshot mətnini OCR edir, confidence verir. | Model ölçüsü və CPU xərci səbəbindən runtime-a əlavə edilmir. DOM mətni əsas, screenshot isə sonrakı OCR üçün saxlanır. |
| foliojs--fontkit | TTF/OTF/WOFF font metadata, glyph coverage, layout və variable axis məlumatını oxuyur. | Original font resursu saxlanır. Font processing və WOFF2 decoder optional offline mərhələdir; istifadə olunmamış glyph-lər UI məzmunu deyil. |
| mapbox--vector-tile-js | PBF tile layer/feature/geometriya məlumatını açır və extent-i qoruyur. | Mövcud offline parser saxlanır. Əhatə yalnız sessiyada yüklənmiş tile-lar üçündür. |
| maplibre--maplibre-style-spec | Style layer/source/source-layer, filter və expression əlaqəsini modelləşdirir. | Style JSON və faktiki tile-lar saxlanır; bütün coğrafi xəritə serveri çıxarılmış sayılmır. Əlavə renderer dependency deyil. |
| vega--vega-lite | Chart spec data field, encoding, scale və transform niyyətini göstərir. | Təqdim olunmuş spec/dataset qorunur. Tək canvas şəklindən eyni chart schema-sı bərpa edilmiş sayılmır. |
| donmccurdy--glTF-Transform | Scene graph, mesh/material/texture/animation və xarici buffer istinadlarını vahid modeldə oxuyur. | Original glTF/GLB saxlanır. Xarici buffer fetch/transform capture-a əlavə edilmir; parser optional offline namizəddir. |
| gpac--mp4box.js | Progressive ISO-BMFF parsing track/sample və moov metadata-sını məzmuna baxaraq çıxarır. | MP4 byte-ları əsas sübutdur. Manifest və ya ilk range bütün media faylı sayılmır; MP4Box optional offline namizəddir. |
| videojs--m3u8-parser | HLS variant, segment timeline, key declaration və media group-ları ayırır. | Captured playlist və faktiki seqmentlər saxlanır. Parser bütün videonu yükləməz və DRM-i açmaz; runtime decoder əlavə olunmur. |
| videojs--mpd-parser | DASH representation, segment template və timeline-in manifest səviyyəsində mənasını verir. | Original MPD və müşahidə edilmiş byte-lar qorunur. Elan olunmuş representation yüklənmiş media hesab edilmir. |
| w3c--webvtt.js | Cue time interval, mətn və parse diaqnostikası üst-üstə düşən subtitrləri ayrı saxlayır. | Mövcud offline parser saxlanır. Subtitle yalnız `.vtt` byte-ları gəlibsə strukturlaşdırılır. |
| webrtc--samples | PeerConnection lifecycle ilə media/data channel trafikinin HTTP-dən fərqli olduğu görünür. | HTTP/WebSocket capture ixtiyari WebRTC payload-larını əhatə etmir. Saytın peer connection-ları patch və ya yönləndirilməyib. |
| mozilla--pdf.js | PDF structure, page metadata, text extraction və range loading-i ayrıdır. | Mövcud offline parser saxlanır. Natamam range və encrypted/scan-only sənəddə mətn tamlığı iddia edilmir; original PDF byte-ları qalır. |
| exceljs--exceljs | Workbook/worksheet streaming model formula və cached result-u ayırır; styles və ZIP paketini oxuyur. | Mövcud offline parser saxlanır. ExcelJS browser capture bundle-ına girmir; formula hesablanmır. |
| mwilliamson--mammoth.js | DOCX paragraph/style və relationship-lərdən semantik HTML/mətn çıxarır. | Mövcud offline parser saxlanır. Törəmə HTML original layout ilə eyniləşdirilmir; DOCX özü qorunur. |
| scanny--python-pptx | OPC package və slide shape tree qruplaşma, text run və relationship-ləri saxlayır. | Python runtime extension-a daxil edilmir. PPTX byte-ları əldə edilir; slaydların dərin parse-i ayrıca offline namizəddir. |

## 2.2-də konkret əlavə olunanlar

`capture/resources.ts` renderer-də qalan document və subresource məzmununu götürür. Əvvəlki HTTP vaxtı/header-i olmayan resurs üçün yeni HTTP hadisəsi yaradılmır. CacheStorage 100 entry-lik səhifələrlə oxunur; hər origin üçün 1000 entry həddi və hər body üçün mövcud ölçü/kvota həddi var. `Vary` variantı üçün sorğunun header-ləri ötürülür. Origin-dən kənar məzmunun body-si və header dəyərləri ixrac edilmir.

`capture/page-state.ts` local/session storage ilə yanaşı IndexedDB-nin record count, key, value və index sxemlərini readonly transaction-larla çıxarır. Date, RegExp, BigInt, qeyri-sonlu number, array, sparse array, Map, Set, ArrayBuffer, typed array, Blob/File və dövri/shared istinad üçün tipli JSON formatı var. Naməlum tiplər və limitlər `Truncated`, `complete:false` və loss qeydləri ilə göstərilir. Standart hədd 4 MiB hesablanmış storage büdcəsi, dəyər başına 1 MiB, snapshot başına 5000 record və 6 saniyədir. Bu hədlər bütün server DB-sinin çıxarıldığı iddiasına çevrilmir.

`capture/debugger.ts` dedicated worker-ləri, nested worker-ləri və onların allowed-origin şəbəkəsini ayrıca target sessiyası ilə müşahidə edir. Başlanarkən qısa saxlanılan target uğursuz init və icazəsiz origin halında da davam etdirilir. Həmin frame URL-lərinə aid cookie-lər, o cümlədən HttpOnly metadatası dərin rejimin storage artefaktına yazılır; digər saytların cookie bazası oxunmur. Brauzerin qaytardığı runtime WASM bytecode-u da saxlanır.

`export/site.ts` orijinal faylları `site/files/` altında content hash suffix-i ilə ayırır; eyni URL-in müxtəlif cavabları bir-birini əvəz etmir. `site/manifest.jsonl` bütün URL/hash/provenance əlaqələrini saxlayır. `storage/` birbaşa oxunan JSON-ları verir. ZIP yolları traversal, Windows reserved name və qadağan olunmuş simvollara qarşı normallaşdırılır; original URL manifestdə qalır.

İstifadə və son yoxlama nəticələri [capture sənədində](RESEARCH-AND-CAPTURE.md) və [verification.json](verification.json) faylındadır.


## 2.6.0 — large-session integrations (2026-12-07)

Live GitHub metadata/tag/source/license checks and local package sources were reviewed for the concrete candidates below. Evidence downloads reside in `.local/verification-2.6.0/`. GitHub repository search for `indexeddb streaming zip extension` returned HTTP 403; this search is blocked-external, not a completed new repository survey. The earlier 108-repository decisions remain context, not evidence of a new full source audit.

| Gap / alternatives | Inspected version / source / licensing | Decision, adapter, tests and cost |
| --- | --- | --- |
| Chunk hashing; WebCrypto whole-body vs noble vs existing hash-wasm | noble-hashes 2.5.0 annotated tag 917cfef287c6f45e765187c65af72e6abda7135e: SHA2 implementation and hash tests, MIT; hash-wasm 4.13.0 commit 867bb9764fbff6dc4808a54f40e3249f474678f9: lib/sha256.ts, SHA256 tests, actual MIT LICENSE | **Use existing hash-wasm**, already transitive through warcio and already in notices/CSP. Pin as direct 4.13.0. Noble PoC removed. Local 64 MiB benchmark: noble 1922ms, hash-wasm 1523ms (contended machine, not a general performance claim). Incremental createSHA256 in writer/recovery; crypto.subtle remains small-body path. Existing wasm-unsafe-eval CSP covers embedded WASM. No remote code or extra crypto dependency. SHA/readback/migration tests and real stress prove adapter. |
| ZIP streaming/compression/ZIP64/cancel | zip.js 2.25.1 commit f580fba789eb5eae54eb559267735eb2ecd4bc2d; actual BSD LICENSE and lib/core/zip-writer.js reviewed; existing package pinned | **Extend existing**. Deflate level1, ZIP64, compact option, AbortSignal and disk sink. No second ZIP library or remote worker. Central directory still has per-file memory cost. Real browser roundtrip + large CRC/SHA verifier. |
| WARC digest pass retained payload chunks | warcio 2.4.12 commit e0fec5a0b5832b07eb9248226c042ac8f4be04ad; installed src/lib/warcserializer.ts, warcrecord, package LICENSE examined | **Extend existing** externalBuffer adapter: digest reads durable body, write is no-op, readAll rereads immutable chunks. Lazy asset lookup and disk dedup/header indexes. Standard parser verifies records. Package metadata declares Apache-2.0 while installed LICENSE text is MIT; existing notices preserve delivered license, do not infer legal identity from API metadata. No WACZ label. |
| Transaction/migration/indexed export grouping | idb 8.0.4 annotated tag d788b70f2da27e6da3718090f3845ba21f6a97b1; installed proxy/cursor methods and actual ISC license | **Retain idb**. Add atomic chunk/journal schema and temporary export indexes; no second database abstraction. Dexie has no measured benefit warranting migration. Legacy fixtures and version downgrade rejection tested. |
| Fair admission and worker parser cancellation | p-queue/Comlink alternatives from prior decisions | Small round-robin queue used because existing CaptureIO needs tab fairness and explicit late-result guards; timeout is not cancellation. Native child process IPC for CLI parser allows kill and heap cap, without pretending MV3 JSON messaging transfers buffers. No unused dependency. |
| Broader replay/GPU/framework/media coverage | rrweb, Spector.js, webgpu_inspector, MP4Box and protobuf/WASM candidates in prior register | No new adapter accepted in this release. Deep coverage changes were lower priority than confirmed storage/export/stop defects. Do not claim a new license/source audit for these candidates; automatic exploration and heavy capture remain open. AGPL reference projects remain architecture references, no copied implementation. |

Chrome storage/unlimitedStorage and Network.streamResourceContent documentation was fetched directly from official hosts when the web search tool returned HTTP 400. unlimitedStorage covers extension storage quotas/eviction, not physical disk or RAM. Current CFT stable metadata was 158.0.8127.107; installed desktop Chrome was 158.0.8127.108; Playwright test Chromium was 159.0.8154.6. Minimum-version experiment and all failures are recorded separately in verification, never converted into a passing compatibility claim.
