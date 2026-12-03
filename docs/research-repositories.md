# Yerli araşdırma repoları

97 repo, 227 əsas modul və avtomatik izlənmiş 1507 əlaqəli modul. Commit, SHA-256, import əlaqələri, package asılılıqları və test inventarı `research-inventory.json` daxilindədir.

Əsas modulların arxitektura qiymətləndirilməsi və avtomatik statik inventar aparılıb; bütün repo sətirlərinin əl ilə auditi və xarici repoların testlərinin icrası iddia edilmir. Qərarların səbəbləri [ayrıca qiymətləndirmədə](research-decisions.md) verilir.

| Repo / commit | Baxılan modullar | Güclü hissə | Qərar |
| --- | --- | --- | --- |
| abdulmisbaudeen001-netizen--Website-Intelligence-Agent `c4283b814045` | `website-intelligence-agent.zip!wia/src/browser/engine.js`, `website-intelligence-agent.zip!wia/src/code/index.js`, `website-intelligence-agent.zip!wia/src/evidence/store.js` | Code index, declared source maps, embedded originals and bounded evidence | reference only: no explicit license; source archive inspected without executing; server/LLM runtime not included |
| adityakhadsecode--ModelHarbor `54c54d93b82e` | `page-hook.js`, `background.js`, `formats.js`, `content.js` | Binary format sniffing, Blob URL lifecycle and 3D model dependency capture | MIT reference; independent DOM-referenced blob/data capture added; no main-world prototype hooks or transformed model exports |
| antonmedv--finder `a8d83110d3d0` | `finder.ts` | Unique CSS locators, selector cost and bounded search | reference |
| apache--arrow-js `f547423d9f9c` | `src/ipc/reader.ts`, `src/io/stream.ts` | Arrow IPC schema and record batches | existing offline parser |
| APIDevTools--swagger-parser `3ac7860717bf` | `lib/index.js`, `lib/validators/spec.js` | OpenAPI validation and reference resolution | defer: automatic external reference fetching is unsuitable for passive capture |
| babel--babel `500dd4cd0ba3` | `packages/babel-parser/src/index.ts`, `packages/babel-parser/src/parser/statement.ts` | JavaScript AST without evaluating site code | existing offline parser |
| BabylonJS--Spector.js `755e6a7671e5` | `src/spector.ts`, `src/backend/spies/canvasSpy.ts`, `src/backend/spies/contextSpy.ts`, `src/shared/capture/capture.ts` | WebGL command/state inspection and canvas context instrumentation | reference: full GPU replay requires early instrumentation; independent native canvas pixel snapshots added |
| boniaditya--WebArchive-Pilot `edc50325e294` | `background.js`, `archive-export.js`, `mhtml.js` | Browser MHTML and archive packaging | reference: native pageCapture already present |
| ChromeDevTools--devtools-frontend `6d1886f3afcd` | `front_end/models/har/Log.ts`, `front_end/models/har/Writer.ts` | HAR bodies, timing, redirect hops and stream messages | adapt |
| ChromeDevTools--devtools-protocol `3df8ed24be93` | `pdl/domains/Network.pdl`, `pdl/domains/DOMSnapshot.pdl`, `pdl/domains/Page.pdl`, `pdl/domains/Accessibility.pdl`, `pdl/domains/DOMStorage.pdl`, `pdl/domains/Target.pdl`, `pdl/domains/CacheStorage.pdl` | Browser bodies, renderer resource recovery, cookies, cache bodies, worker/frame sessions, layout and accessibility | adapt |
| colinhacks--zod `d40c32991043` | `packages/zod/src/v4/core/parse.ts`, `packages/zod/src/v4/core/schemas.ts` | Runtime validation at trust boundaries | defer: Valibot already supplies this capability |
| csstree--csstree `f8980154f791` | `lib/parser/create.js`, `lib/syntax/node/Url.js`, `lib/walker/create.js` | CSS syntax trees and resource references | existing offline parser |
| dequelabs--axe-core `32d9bd503128` | `lib/commons/table/to-grid.js`, `lib/commons/table/get-headers.js` | Table cell spans and header associations | reference |
| dexie--Dexie.js `d9b3642ee2c6` | `src/classes/transaction/transaction.ts`, `src/classes/table/table.ts` | Atomic IndexedDB transactions and bulk operations | defer: preserve the existing idb transaction model |
| donmccurdy--glTF-Transform `8e2a94a2616d` | `packages/core/src/io/reader.ts`, `packages/core/src/io/node-io.ts` | GLTF and GLB scene structure | offline candidate: retain source bytes before transforming |
| eclipsesource--jsonforms `fe789f416c47` | `packages/core/src/util/schema.ts`, `packages/core/src/mappers/renderer.ts` | JSON schema form semantics | defer: schema cannot be inferred completely from visible controls |
| ekalinin--sitemap.js `15cce38b75f4` | `lib/sitemap-parser.ts`, `lib/sitemap-index-parser.ts` | Sitemap URL and sitemap index discovery | offline candidate: do not crawl links automatically |
| eps1lon--dom-accessibility-api `a1828981f407` | `sources/accessible-name-and-description.ts`, `sources/accessible-description.ts`, `sources/getRole.ts` | Accessible role, name and description | existing dependency; improve DOM semantics |
| exceljs--exceljs `5bed18b45e82` | `lib/xlsx/xlsx.js`, `lib/stream/xlsx/workbook-reader.js` | XLSX worksheets and streaming rows | existing offline parser |
| focus-trap--tabbable `59636fb75349` | `src/index.js` | Tab focus, inert elements and shadow tree traversal | existing collector dependency |
| foliojs--fontkit `7a520bc3cf66` | `src/base.js`, `src/TTFFont.js`, `src/WOFF2Font.js` | Font metadata, glyph coverage and variable axes | offline candidate: native/WASM decoding increases bundle size |
| formatjs--formatjs `6ae9d7b7a3de` | `packages/icu-messageformat-parser/index.ts`, `packages/icu-messageformat-parser/parser.ts` | ICU message catalog syntax | offline candidate: source catalogs are not always delivered |
| gildas-lormeau--single-file-core `5289faa41c0b` | `core/index.js`, `core/processor-helper.js`, `single-file-frames.js` | Rendered DOM, frame documents, CSS and media serialization | architecture reference only: AGPL implementation is not copied |
| gildas-lormeau--zip.js `f580fba789eb` | `lib/core/zip-writer.js`, `lib/core/streams/codec-stream.js` | Streaming ZIP with backpressure and bounded memory | existing exporter dependency |
| goddivor--show-xhr-url `1707cb403c3f` | `src/background/index.ts`, `src/background/request-body.ts`, `src/background/request-store.ts` | webRequest lifecycle, upload bodies and coalesced storage | reference |
| GoogleChrome--chrome-extensions-samples `fc8ae1ef3319` | `api-samples/debugger/service-worker.js`, `api-samples/devtools/panels/devtools.js`, `api-samples/tabs/screenshot/service-worker.js` | MV3 debugger, DevTools and screenshot APIs | adapt |
| GoogleChrome--lighthouse `a137e62ad0d1` | `core/lib/network-recorder.js`, `core/gather/driver/network.js` | Network lifecycle, redirects, idle and cache evidence | reference |
| GoogleChrome--web-vitals `94b3b4bced9d` | `src/onCLS.ts`, `src/onINP.ts`, `src/onLCP.ts` | Observed performance metrics | existing collector dependency |
| GoogleChrome--workbox `4ea3138a120f` | `packages/workbox-core/src/cacheNames.ts`, `packages/workbox-precaching/src/PrecacheController.ts`, `packages/workbox-strategies/src/StrategyHandler.ts` | Cache keys, Vary request headers and stored response bodies | adapt cache semantics using native read-only CDP; do not install a site service worker |
| gpac--mp4box.js `ba75abc9138d` | `src/isofile.ts`, `src/parser.ts` | ISO BMFF track and sample metadata | offline candidate: complete media is not implied by a manifest |
| graphql--graphql-js `301a924739f7` | `src/language/parser.ts`, `src/language/visitor.ts` | GraphQL document operations and syntax | existing offline parser |
| grpc--grpc-web `306eb6e57558` | `src/typescript/grpcwebstreamparser.ts`, `src/typescript/grpcwebclientreadablestream.ts` | Incremental gRPC-Web message and trailer frames | offline candidate: protobuf messages need their schema |
| guybedford--es-module-lexer `77a284fd77be` | `src/lexer.ts` | Static/dynamic imports and exports | existing offline parser |
| guybedford--es-module-shims `f19f14682538` | `src/resolve.js`, `src/es-module-shims.js` | Import-map scopes and module resolution | reference: keep observed import maps and source |
| hasanbayatme--opfs-explorer `8e6dce5a8411` | `src/panel/api.ts`, `src/test/api.test.ts` | OPFS enumeration, file reads, per-operation limits and DevTools fallback | reference; Catcher uses its existing isolated-world CDP path |
| httpwg--http-core `bde37f634681` | `rfc9110.xml`, `rfc9111.xml` | HTTP bodies, status codes, encodings and cache semantics | reference |
| hyparam--hyparquet `8b0a9b8ea692` | `src/read.js`, `src/metadata.js` | Parquet footer/schema and row groups | existing offline parser |
| i18next--i18next `34e272f8741a` | `src/ResourceStore.js`, `src/BackendConnector.js` | Loaded locale resources and backend URLs | reference: capture delivered catalogs without probing other languages |
| inikulin--parse5 `c9037808cce1` | `packages/parse5/lib/parser/index.ts`, `packages/parse5/lib/serializer/index.ts` | Standards based HTML parsing and serialization | existing indirect dependency via jsdom |
| jakearchibald--idb `654c746bef13` | `src/entry.ts`, `src/wrap-idb-value.ts`, `src/async-iterators.ts` | Transaction completion and cursor iteration | existing storage dependency |
| jridgewell--sourcemaps `b7600158f4de` | `packages/trace-mapping/src/trace-mapping.ts`, `packages/remapping/src/remapping.ts` | Embedded source content and original code locations | existing offline parser |
| jsdom--jsdom `a9029cfca467` | `lib/api.js`, `lib/jsdom/browser/resources/jsdom-dispatcher.js` | Offline document parsing with script execution disabled | existing offline parser |
| kewisch--ical.js `e6b2e61930d8` | `lib/ical/parse.js`, `lib/ical/component_parser.js` | iCalendar event and recurrence data | offline candidate |
| kriszyp--cbor-x `b36f2c2d32cb` | `decode.js`, `stream.js` | CBOR binary structured responses | offline candidate |
| lovell--sharp `0620059c5220` | `lib/input.mjs`, `lib/constructor.mjs` | Image metadata, transformations and rendering | defer: native Node module belongs outside the extension |
| Majid-Ali-Watto--flow-recorder-fe-and-apis `e9a997e09700` | `js/background.js`, `js/exporters.js`, `js/history.js`, `tests/unit.test.mjs` | CDP request/console/WS/SSE flows, persistent history and export | reference only: no explicit license; existing Catcher binary capture and target handling retained |
| mapbox--pixelmatch `40558aa7a835` | `index.js` | Pixel differences between matching viewports | offline candidate: preserve screenshots first |
| mapbox--vector-tile-js `e2c0a254da7b` | `index.js` | Vector tile layers and features | existing offline parser |
| maplibre--maplibre-style-spec `979879f16c89` | `src/validate_style.ts`, `src/expression/index.ts` | Map style, source and layer relationships | reference: capture style JSON and requested tiles |
| maraisr--meros `87ed69fe97f5` | `src/browser.ts`, `src/node.ts` | Incremental multipart HTTP boundaries | offline candidate |
| microsoft--playwright `60051902e020` | `packages/playwright-core/src/server/chromium/crNetworkManager.ts`, `packages/injected/src/ariaSnapshot.ts`, `packages/injected/src/selectorGenerator.ts` | Frame sessions, response correlation and semantic DOM evidence | reference and browser verification |
| mozilla--pdf.js `4034f85b7f8e` | `src/display/api.js`, `src/core/document.js` | PDF text, page and document metadata | existing offline parser |
| mozilla--readability `ab4027a8b376` | `Readability.js`, `Readability-readerable.js` | Article extraction from cloned DOM | existing offline parser |
| msgpack--msgpack-javascript `6d4b666f061e` | `src/Decoder.ts`, `src/decodeAsync.ts` | MessagePack binary responses and stream decoding | existing offline parser |
| mwilliamson--mammoth.js `5171a9072f8b` | `lib/index.js`, `lib/docx/docx-reader.js` | DOCX document structure | existing offline parser |
| naptha--tesseract.js `a1ca80d9e31c` | `src/createWorker.js`, `src/worker-script/index.js` | OCR of captured screenshots | offline candidate: worker/model assets are substantial |
| nicjansma--resourcetiming-compression.js `bcfecc89be25` | `src/resourcetiming-compression.js`, `src/resourcetiming-decompression.js` | Resource timing field encoding | defer: retain uncompressed typed timing evidence |
| nikhailor-dev--network-har-recorder `fae57474025c` | `LICENSE` | Repository search advertises a HAR recorder but checkout contains only a license | reject implementation selection: no recorder source available at reviewed commit |
| oddbird--popover-polyfill `d2e9d459367f` | `src/popover.ts`, `src/popover-helpers.ts` | Popover open state, focus and top layer semantics | reference |
| open-circle--valibot `1dedcd1fa7e7` | `library/src/schemas/strictObject/strictObject.ts`, `library/src/schemas/variant/variant.ts` | Strict bounded runtime evidence validation | existing protocol dependency |
| open-telemetry--opentelemetry-js-contrib `ddafd7f10760` | `README.md`, `packages/instrumentation-document-load/src/instrumentation.ts` | Instrumentation and timing correlation | reference: verify modules in this checkout; debugger avoids patching site requests |
| orkhust--raw-capture `b4afb8cc5712` | `src/capture/document.ts`, `src/storage/database.ts`, `src/entrypoints/background.ts` | Baseline typed collector and atomic storage | compare with current working tree; preserve existing changes |
| PapaParse--PapaParse `ae73d2a96639` | `papaparse.js` | CSV quoting, fields and malformed row diagnostics | existing offline parser |
| projectwallace--css-analyzer `45f12eea3c9f` | `src/index.ts`, `src/collectors/selectors.ts`, `src/extract/fonts.ts` | CSS selectors, fonts and design statistics | reference: build on existing CSS AST parser |
| puppeteer--puppeteer `231e17c90148` | `packages/puppeteer-core/src/cdp/ResponseBodyStream.ts`, `packages/puppeteer-core/src/cdp/ResponseBodyStream.test.ts`, `packages/puppeteer-core/src/cdp/NetworkManager.ts` | Response streaming with bufferedData before racing dataReceived events, target lifecycle | adapt protocol ordering with bounded aggregate buffers and partial HTTP exports; no runtime Puppeteer dependency |
| rbren--rss-parser `394178530e87` | `lib/parser.js`, `lib/fields.js` | RSS and Atom feed content | offline candidate |
| react--react `f732f2ad70f3` | `packages/react-devtools-shared/src/backend/fiber/renderer.js`, `packages/react-devtools-shared/src/hook.js` | React fiber/component metadata and renderer hooks | defer: private internals vary; capture framework independent DOM and runtime files |
| remix-run--react-router `e6d207480d91` | `packages/react-router/lib/router/history.ts`, `packages/react-router/lib/router/router.ts` | SPA history, route loaders and navigation lifecycle | reference: browser navigation plus captured API responses |
| rexxars--eventsource-parser `f46b5575f726` | `src/parse.ts`, `src/stream.ts` | Chunked SSE with named events, IDs and retries | reference: native protocol events retain event names and IDs |
| rrweb-io--rrweb `33ad9604e14a` | `packages/rrweb/src/record/mutation.ts`, `packages/rrweb/src/record/shadow-dom-manager.ts`, `packages/rrweb/src/record/observer.ts`, `packages/rrweb-snapshot/src/snapshot.ts` | Stable node IDs, mutation batches, root lifecycle and snapshots | adapt concepts in the existing collector |
| scanny--python-pptx `278b47b1dedd` | `src/pptx/presentation.py`, `src/pptx/opc/serialized.py` | PowerPoint package and slide text | defer: optional external Python analysis tool |
| scrapinghub--extruct `d24f5414fd32` | `extruct/jsonld.py`, `extruct/w3cmicrodata.py`, `extruct/opengraph.py` | JSON-LD, Microdata, RDFa and OpenGraph content | reference: raw rendered document preserves these inputs |
| shogo452--netsnap `acc582a000d4` | `devtools.js`, `background.js`, `utils.js` | DevTools HAR/body archive and response mapping | reference |
| sindresorhus--file-type `9b7912ae4753` | `source/index.js`, `source/parser.js` | Binary signature detection independent of URL suffix | existing offline parser |
| socketio--socket.io `6bc7358f591a` | `packages/socket.io-parser/lib/index.ts`, `packages/engine.io-parser/lib/index.ts` | Socket.IO/Engine.IO packet framing | reference: retain raw WebSocket frames before interpretation |
| Sudobility--raidr_extension `96c850c99a62` | `src/background/cdpSession.ts`, `src/background/sourceMaps.ts`, `src/background/requestAssembler.ts`, `src/offscreen/viteManifest.ts`, `src/introspect/probes.ts` | Declared source maps, lazy Vite chunk discovery, navigation and coverage | BUSL-1.1 architecture reference only; no code copied; independent declared-map retrieval, no speculative URLs |
| svg--svgo `31194fb4b3b5` | `lib/parser.js`, `lib/svgo.js` | SVG AST and optimization | defer transformations: original SVG is stronger evidence |
| TheWizardNexus--DBOPFS-Studio `5b93a2a4a4f0` | `extension/agent/dbopfs-page-agent.js`, `extension/shared/dbopfs-protocol.js`, `extension/shared/dbopfs-client.js` | Origin-correct OPFS access, raw files and database-specific adapter | PolyForm Noncommercial reference only; no code copied; raw original OPFS files retained without app schema assumptions |
| tomayac--opfs-explorer `14f7748ce0a4` | `contentscript.js`, `serviceworker.js` | Read OPFS in the inspected origin, recursive paths and binary file metadata | adapt native read-only OPFS traversal with deadlines and byte budgets; no code copied |
| vega--vega-lite `2e892a15c227` | `src/compile/compile.ts`, `src/spec/index.ts` | Chart specification, data and encoding relationships | reference: capture delivered chart specs and datasets |
| videojs--m3u8-parser `b0cbc6d9a565` | `src/parser.js`, `src/parse-stream.js` | HLS variants, keys and segments | offline candidate: no claim to decrypted media |
| videojs--mpd-parser `370a9484adfe` | `src/index.js`, `src/toPlaylists.js`, `src/segment/timelineTimeParser.js` | DASH representations and segment timelines | offline candidate |
| vitejs--vite `b0fee6802283` | `packages/vite/src/node/plugins/importAnalysis.ts`, `packages/vite/src/node/plugins/manifest.ts` | Build manifest, dynamic import and asset dependencies | reference: capture actual delivered bundles and maps |
| vuejs--devtools `23c59f711d36` | `packages/kit/src/hook/install.ts`, `packages/kit/src/hook/normalize.ts` | Vue hook and application/component events | defer: framework internals are optional and version dependent |
| w3c--csswg-drafts `5bed33621bd6` | `cssom-1/Overview.bs`, `css-shadow-1/Overview.bs` | CSSOM serialization, styles and shadow encapsulation | reference |
| w3c--resource-timing `4149bac96395` | `index.bs` | Timing, transfer sizes and cross-origin visibility constraints | reference |
| w3c--webvtt.js `986949ecadd6` | `parser.js` | Timed text cues and parsing errors | existing offline parser |
| WebAssembly--wabt `2cefeba9fa17` | `src/binary-reader.cc`, `src/wat-writer.cc` | WebAssembly binary disassembly and imports | offline candidate: preserve WASM binary first |
| webcomponents--custom-elements-manifest `d2f79f0d22c4` | `schema.json`, `schema.d.ts` | Custom element properties, events, slots and CSS parts | reference: preserve delivered manifest |
| webrecorder--archiveweb.page `77c32c6e60c6` | `src/recorder.ts`, `src/requestresponseinfo.ts`, `src/ext/browser-recorder.ts` | Debugger body capture, frame sessions and archival lifecycle | architecture reference only: AGPL implementation is not copied |
| webrecorder--browsertrix-crawler `819c7c560f50` | `src/util/recorder.ts`, `src/util/screenshots.ts`, `src/util/textextract.ts`, `src/crawler.ts` | Browser-based crawling, resource acquisition, text snapshots and WACZ pipeline | architecture reference only; AGPL code not copied; crawling/server/container runtime not bundled |
| webrecorder--specs `1ada67db19c4` | `wacz/1.2.0/index.md` | WACZ package indexes, digests and page lists | defer: a ZIP of WARC files is not automatically WACZ |
| webrecorder--wabac.js `ffd226743595` | `src/rewrite/index.ts`, `src/harloader.ts`, `src/archivedb.ts` | Replay URL rewriting and archive lookup | architecture reference only: replay engine is separate from capture |
| webrecorder--warcio.js `e0fec5a0b583` | `src/lib/warcrecord.ts`, `src/lib/warcserializer.ts`, `src/lib/warcparser.ts` | WARC request/response serialization, digests and streaming | existing dependency; extend genuine HTTP records |
| webrtc--samples `6bd116932df2` | `src/content/peerconnection/pc1/js/main.js`, `src/content/peerconnection/states/js/main.js` | Peer connection state and media transport boundaries | defer: HTTP/WebSocket capture does not capture arbitrary WebRTC media |
| WICG--file-system-access `93119927fa7a` | `index.bs`, `README.md` | Filesystem permission boundaries and origin-specific storage versus external user files | specification reference; no external file picker or write access |
| wxt-dev--wxt `6f5531e4fdab` | `packages/wxt/src/utils/define-content-script.ts`, `packages/wxt/src/utils/define-background.ts`, `packages/wxt/src/internal/manifest.ts`, `packages/wxt/src/internal/build-entrypoints.ts`, `packages/wxt/src/virtual/content-script-isolated-world-entrypoint.ts` | Manifest V3 entrypoints, isolated worlds and content script registration | existing extension framework |
