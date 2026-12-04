"""Inventory the local research checkout and fingerprint the reviewed source modules.

Usage: python scripts/audit_research.py RESEARCH_ROOT [OUTPUT_DIR]
This reads the research repositories; it never installs or executes their code.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import zipfile

# Repository | source modules | useful capability | integration decision
CATALOG = """
antonmedv--finder|finder.ts|Unique CSS locators, selector cost and bounded search|reference
apache--arrow-js|src/ipc/reader.ts;src/io/stream.ts|Arrow IPC schema and record batches|existing offline parser
APIDevTools--swagger-parser|lib/index.js;lib/validators/spec.js|OpenAPI validation and reference resolution|defer: automatic external reference fetching is unsuitable for passive capture
babel--babel|packages/babel-parser/src/index.ts;packages/babel-parser/src/parser/statement.ts|JavaScript AST without evaluating site code|existing offline parser
boniaditya--WebArchive-Pilot|background.js;archive-export.js;mhtml.js|Browser MHTML and archive packaging|reference: native pageCapture already present
ChromeDevTools--devtools-frontend|front_end/models/har/Log.ts;front_end/models/har/Writer.ts;front_end/core/sdk/NetworkManager.ts;front_end/core/sdk/DOMDebuggerModel.ts|HAR bodies, ExtraInfo redirect ordering, listener script/node locations and live messages|adapt header alignment and listener metadata, without DevTools UI dependency
ChromeDevTools--devtools-protocol|pdl/domains/Network.pdl;pdl/domains/DOMSnapshot.pdl;pdl/domains/Page.pdl;pdl/domains/Accessibility.pdl;pdl/domains/DOMStorage.pdl;pdl/domains/Target.pdl;pdl/domains/CacheStorage.pdl;pdl/domains/DOMDebugger.pdl;json/js_protocol.json|Native network, descriptor inspection, global lexicals, bindings, frame/worker sessions and event listeners|adapt; page/worker runtime graphs, real headers and native observers added
colinhacks--zod|packages/zod/src/v4/core/parse.ts;packages/zod/src/v4/core/schemas.ts|Runtime validation at trust boundaries|defer: Valibot already supplies this capability
csstree--csstree|lib/parser/create.js;lib/syntax/node/Url.js;lib/walker/create.js|CSS syntax trees and resource references|existing offline parser
dequelabs--axe-core|lib/commons/table/to-grid.js;lib/commons/table/get-headers.js|Table cell spans and header associations|reference
dexie--Dexie.js|src/classes/transaction/transaction.ts;src/classes/table/table.ts|Atomic IndexedDB transactions and bulk operations|defer: preserve the existing idb transaction model
donmccurdy--glTF-Transform|packages/core/src/io/reader.ts;packages/core/src/io/node-io.ts|GLTF and GLB scene structure|offline candidate: retain source bytes before transforming
eclipsesource--jsonforms|packages/core/src/util/schema.ts;packages/core/src/mappers/renderer.ts|JSON schema form semantics|defer: schema cannot be inferred completely from visible controls
ekalinin--sitemap.js|lib/sitemap-parser.ts;lib/sitemap-index-parser.ts|Sitemap URL and sitemap index discovery|offline candidate: do not crawl links automatically
eps1lon--dom-accessibility-api|sources/accessible-name-and-description.ts;sources/accessible-description.ts;sources/getRole.ts|Accessible role, name and description|existing dependency; improve DOM semantics
exceljs--exceljs|lib/xlsx/xlsx.js;lib/stream/xlsx/workbook-reader.js|XLSX worksheets and streaming rows|existing offline parser
focus-trap--tabbable|src/index.js|Tab focus, inert elements and shadow tree traversal|existing collector dependency
foliojs--fontkit|src/base.js;src/TTFFont.js;src/WOFF2Font.js|Font metadata, glyph coverage and variable axes|offline candidate: native/WASM decoding increases bundle size
formatjs--formatjs|packages/icu-messageformat-parser/index.ts;packages/icu-messageformat-parser/parser.ts|ICU message catalog syntax|offline candidate: source catalogs are not always delivered
gildas-lormeau--single-file-core|core/index.js;core/processor-helper.js;single-file-frames.js|Rendered DOM, frame documents, CSS and media serialization|architecture reference only: AGPL implementation is not copied
gildas-lormeau--zip.js|lib/core/zip-writer.js;lib/core/streams/codec-stream.js|Streaming ZIP with backpressure and bounded memory|existing exporter dependency
goddivor--show-xhr-url|src/background/index.ts;src/background/request-body.ts;src/background/request-store.ts|webRequest lifecycle, upload bodies and coalesced storage|reference
GoogleChrome--chrome-extensions-samples|api-samples/debugger/service-worker.js;api-samples/devtools/panels/devtools.js;api-samples/tabs/screenshot/service-worker.js|MV3 debugger, DevTools and screenshot APIs|adapt
GoogleChrome--lighthouse|core/lib/network-recorder.js;core/gather/driver/network.js|Network lifecycle, redirects, idle and cache evidence|reference
GoogleChrome--web-vitals|src/onCLS.ts;src/onINP.ts;src/onLCP.ts|Observed performance metrics|existing collector dependency
GoogleChrome--workbox|packages/workbox-core/src/cacheNames.ts;packages/workbox-precaching/src/PrecacheController.ts;packages/workbox-strategies/src/StrategyHandler.ts|Cache keys, Vary request headers and stored response bodies|adapt cache semantics using native read-only CDP; do not install a site service worker
gpac--mp4box.js|src/isofile.ts;src/parser.ts|ISO BMFF track and sample metadata|offline candidate: complete media is not implied by a manifest
graphql--graphql-js|src/language/parser.ts;src/language/visitor.ts|GraphQL document operations and syntax|existing offline parser
grpc--grpc-web|src/typescript/grpcwebstreamparser.ts;src/typescript/grpcwebclientreadablestream.ts|Incremental gRPC-Web message and trailer frames|offline candidate: protobuf messages need their schema
guybedford--es-module-lexer|src/lexer.ts|Static/dynamic imports and exports|existing offline parser
guybedford--es-module-shims|src/resolve.js;src/es-module-shims.js|Import-map scopes and module resolution|reference: keep observed import maps and source
httpwg--http-core|rfc9110.xml;rfc9111.xml|HTTP bodies, status codes, encodings and cache semantics|reference
hyparam--hyparquet|src/read.js;src/metadata.js|Parquet footer/schema and row groups|existing offline parser
i18next--i18next|src/ResourceStore.js;src/BackendConnector.js|Loaded locale resources and backend URLs|reference: capture delivered catalogs without probing other languages
inikulin--parse5|packages/parse5/lib/parser/index.ts;packages/parse5/lib/serializer/index.ts|Standards based HTML parsing and serialization|existing indirect dependency via jsdom
jakearchibald--idb|src/entry.ts;src/wrap-idb-value.ts;src/async-iterators.ts|Transaction completion and cursor iteration|existing storage dependency
jridgewell--sourcemaps|packages/trace-mapping/src/trace-mapping.ts;packages/remapping/src/remapping.ts|Embedded source content and original code locations|existing offline parser
jsdom--jsdom|lib/api.js;lib/jsdom/browser/resources/jsdom-dispatcher.js|Offline document parsing with script execution disabled|existing offline parser
kewisch--ical.js|lib/ical/parse.js;lib/ical/component_parser.js|iCalendar event and recurrence data|offline candidate
kriszyp--cbor-x|decode.js;stream.js|CBOR binary structured responses|offline candidate
lovell--sharp|lib/input.mjs;lib/constructor.mjs|Image metadata, transformations and rendering|defer: native Node module belongs outside the extension
mapbox--pixelmatch|index.js|Pixel differences between matching viewports|offline candidate: preserve screenshots first
mapbox--vector-tile-js|index.js|Vector tile layers and features|existing offline parser
maplibre--maplibre-style-spec|src/validate_style.ts;src/expression/index.ts|Map style, source and layer relationships|reference: capture style JSON and requested tiles
maraisr--meros|src/browser.ts;src/node.ts|Incremental multipart HTTP boundaries|offline candidate
microsoft--playwright|packages/playwright-core/src/server/chromium/crNetworkManager.ts;packages/injected/src/ariaSnapshot.ts;packages/injected/src/selectorGenerator.ts|Frame sessions, response correlation and semantic DOM evidence|reference and browser verification
mozilla--pdf.js|src/display/api.js;src/core/document.js|PDF text, page and document metadata|existing offline parser
mozilla--readability|Readability.js;Readability-readerable.js|Article extraction from cloned DOM|existing offline parser
msgpack--msgpack-javascript|src/Decoder.ts;src/decodeAsync.ts|MessagePack binary responses and stream decoding|existing offline parser
mwilliamson--mammoth.js|lib/index.js;lib/docx/docx-reader.js|DOCX document structure|existing offline parser
naptha--tesseract.js|src/createWorker.js;src/worker-script/index.js|OCR of captured screenshots|offline candidate: worker/model assets are substantial
nicjansma--resourcetiming-compression.js|src/resourcetiming-compression.js;src/resourcetiming-decompression.js|Resource timing field encoding|defer: retain uncompressed typed timing evidence
oddbird--popover-polyfill|src/popover.ts;src/popover-helpers.ts|Popover open state, focus and top layer semantics|reference
open-circle--valibot|library/src/schemas/strictObject/strictObject.ts;library/src/schemas/variant/variant.ts|Strict bounded runtime evidence validation|existing protocol dependency
open-telemetry--opentelemetry-js-contrib|README.md;packages/instrumentation-document-load/src/instrumentation.ts|Instrumentation and timing correlation|reference: verify modules in this checkout; debugger avoids patching site requests
orkhust--raw-capture|src/capture/document.ts;src/storage/database.ts;src/entrypoints/background.ts|Baseline typed collector and atomic storage|compare with current working tree; preserve existing changes
PapaParse--PapaParse|papaparse.js|CSV quoting, fields and malformed row diagnostics|existing offline parser
projectwallace--css-analyzer|src/index.ts;src/collectors/selectors.ts;src/extract/fonts.ts|CSS selectors, fonts and design statistics|reference: build on existing CSS AST parser
rbren--rss-parser|lib/parser.js;lib/fields.js|RSS and Atom feed content|offline candidate
react--react|packages/react-devtools-shared/src/backend/fiber/renderer.js;packages/react-devtools-shared/src/hook.js|React fiber/component metadata and renderer hooks|defer: private internals vary; capture framework independent DOM and runtime files
remix-run--react-router|packages/react-router/lib/router/history.ts;packages/react-router/lib/router/router.ts|SPA history, route loaders and navigation lifecycle|reference: browser navigation plus captured API responses
rexxars--eventsource-parser|src/parse.ts;src/stream.ts|Chunked SSE with named events, IDs and retries|reference: native protocol events retain event names and IDs
rrweb-io--rrweb|packages/rrweb/src/record/mutation.ts;packages/rrweb/src/record/shadow-dom-manager.ts;packages/rrweb/src/record/observer.ts;packages/rrweb-snapshot/src/snapshot.ts|Stable node IDs, mutation batches, root lifecycle and snapshots|adapt concepts in the existing collector
scanny--python-pptx|src/pptx/presentation.py;src/pptx/opc/serialized.py|PowerPoint package and slide text|defer: optional external Python analysis tool
scrapinghub--extruct|extruct/jsonld.py;extruct/w3cmicrodata.py;extruct/opengraph.py|JSON-LD, Microdata, RDFa and OpenGraph content|reference: raw rendered document preserves these inputs
shogo452--netsnap|devtools.js;background.js;utils.js|DevTools HAR/body archive and response mapping|reference
sindresorhus--file-type|source/index.js;source/parser.js|Binary signature detection independent of URL suffix|existing offline parser
socketio--socket.io|packages/socket.io-parser/lib/index.ts;packages/engine.io-parser/lib/index.ts|Socket.IO/Engine.IO packet framing|reference: retain raw WebSocket frames before interpretation
svg--svgo|lib/parser.js;lib/svgo.js|SVG AST and optimization|defer transformations: original SVG is stronger evidence
vega--vega-lite|src/compile/compile.ts;src/spec/index.ts|Chart specification, data and encoding relationships|reference: capture delivered chart specs and datasets
videojs--m3u8-parser|src/parser.js;src/parse-stream.js|HLS variants, keys and segments|offline candidate: no claim to decrypted media
videojs--mpd-parser|src/index.js;src/toPlaylists.js;src/segment/timelineTimeParser.js|DASH representations and segment timelines|offline candidate
vitejs--vite|packages/vite/src/node/plugins/importAnalysis.ts;packages/vite/src/node/plugins/manifest.ts|Build manifest, dynamic import and asset dependencies|reference: capture actual delivered bundles and maps
vuejs--devtools|packages/kit/src/hook/install.ts;packages/kit/src/hook/normalize.ts|Vue hook and application/component events|defer: framework internals are optional and version dependent
w3c--csswg-drafts|cssom-1/Overview.bs;css-shadow-1/Overview.bs|CSSOM serialization, styles and shadow encapsulation|reference
w3c--resource-timing|index.bs|Timing, transfer sizes and cross-origin visibility constraints|reference
w3c--webvtt.js|parser.js|Timed text cues and parsing errors|existing offline parser
WebAssembly--wabt|src/binary-reader.cc;src/wat-writer.cc|WebAssembly binary disassembly and imports|offline candidate: preserve WASM binary first
webcomponents--custom-elements-manifest|schema.json;schema.d.ts|Custom element properties, events, slots and CSS parts|reference: preserve delivered manifest
webrecorder--archiveweb.page|src/recorder.ts;src/requestresponseinfo.ts;src/ext/browser-recorder.ts|Debugger body capture, frame sessions and archival lifecycle|architecture reference only: AGPL implementation is not copied
webrecorder--specs|wacz/1.2.0/index.md|WACZ package indexes, digests and page lists|defer: a ZIP of WARC files is not automatically WACZ
webrecorder--wabac.js|src/rewrite/index.ts;src/harloader.ts;src/archivedb.ts|Replay URL rewriting and archive lookup|architecture reference only: replay engine is separate from capture
webrecorder--warcio.js|src/lib/warcrecord.ts;src/lib/warcserializer.ts;src/lib/warcparser.ts|WARC request/response serialization, digests and streaming|existing dependency; extend genuine HTTP records
webrtc--samples|src/content/peerconnection/pc1/js/main.js;src/content/peerconnection/states/js/main.js|Peer connection state and media transport boundaries|defer: HTTP/WebSocket capture does not capture arbitrary WebRTC media
wxt-dev--wxt|packages/wxt/src/utils/define-content-script.ts;packages/wxt/src/utils/define-background.ts;packages/wxt/src/internal/manifest.ts;packages/wxt/src/internal/build-entrypoints.ts;packages/wxt/src/virtual/content-script-isolated-world-entrypoint.ts|Manifest V3 entrypoints, isolated worlds and content script registration|existing extension framework
tomayac--opfs-explorer|contentscript.js;serviceworker.js|Read OPFS in the inspected origin, recursive paths and binary file metadata|adapt native read-only OPFS traversal with deadlines and byte budgets; no code copied
hasanbayatme--opfs-explorer|src/panel/api.ts;src/test/api.test.ts|OPFS enumeration, file reads, per-operation limits and DevTools fallback|reference; Catcher uses its existing isolated-world CDP path
Sudobility--raidr_extension|src/background/cdpSession.ts;src/background/sourceMaps.ts;src/background/requestAssembler.ts;src/offscreen/viteManifest.ts;src/introspect/probes.ts|Declared source maps, lazy Vite chunk discovery, navigation and coverage|BUSL-1.1 architecture reference only; no code copied; independent declared-map retrieval, no speculative URLs
nikhailor-dev--network-har-recorder|LICENSE|Repository search advertises a HAR recorder but checkout contains only a license|reject implementation selection: no recorder source available at reviewed commit
Majid-Ali-Watto--flow-recorder-fe-and-apis|js/background.js;js/exporters.js;js/history.js;tests/unit.test.mjs|CDP request/console/WS/SSE flows, persistent history and export|reference only: no explicit license; existing Catcher binary capture and target handling retained
BabylonJS--Spector.js|src/spector.ts;src/backend/spies/canvasSpy.ts;src/backend/spies/contextSpy.ts;src/shared/capture/capture.ts|WebGL command/state inspection and canvas context instrumentation|reference: full GPU replay requires early instrumentation; independent native canvas pixel snapshots added
puppeteer--puppeteer|packages/puppeteer-core/src/cdp/ResponseBodyStream.ts;packages/puppeteer-core/src/cdp/ResponseBodyStream.test.ts;packages/puppeteer-core/src/cdp/NetworkManager.ts|Response streaming with bufferedData before racing dataReceived events, target lifecycle|adapt protocol ordering with bounded aggregate buffers and partial HTTP exports; no runtime Puppeteer dependency
webrecorder--browsertrix-crawler|src/util/recorder.ts;src/util/screenshots.ts;src/util/textextract.ts;src/crawler.ts|Browser-based crawling, resource acquisition, text snapshots and WACZ pipeline|architecture reference only; AGPL code not copied; crawling/server/container runtime not bundled
WICG--file-system-access|index.bs;README.md|Filesystem permission boundaries and origin-specific storage versus external user files|specification reference; no external file picker or write access
TheWizardNexus--DBOPFS-Studio|extension/agent/dbopfs-page-agent.js;extension/shared/dbopfs-protocol.js;extension/shared/dbopfs-client.js|Origin-correct OPFS access, raw files and database-specific adapter|PolyForm Noncommercial reference only; no code copied; raw original OPFS files retained without app schema assumptions
adityakhadsecode--ModelHarbor|page-hook.js;background.js;formats.js;content.js|Binary format sniffing, Blob URL lifecycle and 3D model dependency capture|MIT reference; independent Blob lifecycle capture now supplements DOM snapshots; no format transformation
abdulmisbaudeen001-netizen--Website-Intelligence-Agent|website-intelligence-agent.zip!wia/src/browser/engine.js;website-intelligence-agent.zip!wia/src/code/index.js;website-intelligence-agent.zip!wia/src/evidence/store.js|Code index, declared source maps, embedded originals and bounded evidence|reference only: no explicit license; source archive inspected without executing; server/LLM runtime not included
DiscoSecurity--console-capture|inject.js;bridge.js;db.js;manifest.json|Own-descriptor JS surface sweep, bootstrap globals, runtime hooks and persisted evidence|MIT reference; independent CDP graph captures globals/lexicals without getter/toJSON/store calls; secret scanning and taint hooks not included
sebavan--Spector.gpu|src/core/capture/captureSession.ts;src/core/recorders/recorderManager.ts;src/core/spies/deviceSpy.ts;spec/capture-engine.md|WebGPU shader descriptor recording, bounded capture sessions and teardown|MIT reference; independent literal WGSL observer, no GPU commands/textures/replay dependency
velvetfrustum--ispettore|src/backend/webgpu/capture/installWebGpuCapture.js;src/backend/webgl/intercept/apiSpec.js;src/shared/storage/transferSender.js;src/backend/webgl/capture/contextInfo.js|GPU method interception, shader records, capture transfer budgets and descriptor-safe restoration|Apache-2.0 reference; independent GLSL/WGSL source capture and conditional descriptor restoration
markruler--hoardini|src/content/mse-hook.js;src/shared/mse-capture.js;tests/mse-hook.test.js|MediaSource append observation, bounded fragment parsing and capture lifecycle|MIT reference; MediaSource blob is not a Blob file; keep observed HTTP fragments; no playback acceleration/remux pipeline
Jozefpodlecki--media-catch|src/injected/blob-hook.ts;src/injected/media-observer.ts;tests/hook.test.cjs|Native Blob getters, revoked URL retention, bounded read queue and conditional teardown|MIT declared in package.json; independent CDP binding observer reads Blob objects and drains pending reads; no application code copied
udaybhan-0612--UI-CLONER-AI-EXTENSION|ui-cloner-ai/content.js;ui-cloner-ai/utils/styleExtractor.js;ui-cloner-ai/utils/reactGenerator.js;ui-cloner-ai/manifest.json|DOM/style extraction and heuristic HTML/React reconstruction|No explicit license; code not copied; original DOM/CSS/AX and runtime evidence are retained instead of heuristic generated React
brendan-duncan--webgpu_inspector|src/webgpu_inspector.js;src/utils/descriptor_json.js;src/utils/worker_context.js;src/utils/capture_binary.js|WebGPU object identity, worker contexts, shader/binary capture and descriptor serialization|MIT reference; bounded source-only GPU observer and worker integration; replay and arbitrary GPU buffer readback not bundled
FrilLab--frillens|lib/shaders/devtools.ts;lib/runtime/instrumentation.ts;lib/runtime/object-url.ts;lib/assets/recorded-resource.ts|Exact observed resource matching, shader acquisition, bounded hooks, TTL and conditional restoration|MIT reference; independent source observation with an expiring lease and exact descriptor restoration; no reconstructed/sanitized assets substituted for originals
vikaskoppineedi--sessionlens|extension/background.js;extension/content.js;sessionlens/tshark.py;sessionlens/bodies.py|Per-action browser observations plus decrypted packet analysis and cookie/storage changes|MIT reference; OS packet capture, TLS keylog and macOS orchestration cannot run in MV3; real browser ExtraInfo headers are retained
joweyboy12-design--website-replicator|replicator/capture.py;replicator/store.py;replicator/replay.py;replicator/util.py|Route interception, whole-body capture, SQLite archive and original-origin replay|No explicit license; code not copied; changing Range/conditional requests, tracker responses and automatic clicks would alter observed behavior; preserve native traffic and query versions
ai-ecoverse--slicc-cdp|crates/playwright-cli/src/snapshot.rs;crates/playwright-cli/src/recorder.js;crates/cdp-client/src/cdp.rs;src/browser.js|CDP transport/session isolation, semantic node references and action recorder|Apache-2.0 reference; native chrome.debugger remains transport; target session identity added to runtime/listener/DOM artifacts; no external browser server or CLI bundled
""".strip()


def run(args: list[str], cwd: Path) -> str:
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True,
                            encoding="utf-8", errors="replace")
    return result.stdout.strip() if result.returncode == 0 else ""


IMPORT = re.compile(r'''(?:from\s*|require\s*\(|import\s*\()\s*["']([^"']+)["']''')


def source_bytes(repo: Path, relative: str) -> bytes:
    if "!" in relative:
        archive, member = relative.split("!", 1)
        with zipfile.ZipFile(repo / archive) as handle:
            entry = handle.getinfo(member)
            if entry.file_size > 16 * 1024 * 1024:
                raise SystemExit(f"Review archive member too large: {relative}")
            return handle.read(member)
    return (repo / relative).read_bytes()


def related_modules(repo: Path, sources: list[dict]) -> tuple[list, list]:
    """Follow at most three local-import hops; aliases/external packages stay unresolved.

    These are machine-inspected context modules, not a claim of manual line review.
    A hard cap keeps very large monorepos from dominating the inventory.
    """
    queue = [(repo / s["file"], 0) for s in sources if "!" not in s["file"]]
    seen = {p.resolve() for p, _ in queue}
    context, edges = [], []
    for source, depth in queue:
        if depth >= 3:
            continue
        content = source.read_text(encoding="utf-8", errors="replace")
        for specifier in sorted(set(IMPORT.findall(content))):
            if not specifier.startswith("."):
                continue
            base = source.parent / specifier
            candidates = [base]
            if base.suffix in (".js", ".jsx", ".mjs"):
                candidates += [base.with_suffix(s) for s in (".ts", ".tsx")]
            if not base.suffix:
                candidates += [base.with_suffix(s) for s in (".ts", ".tsx", ".js", ".mjs", ".json")]
                candidates += [base / ("index" + s) for s in (".ts", ".tsx", ".js")]
            target = next((p.resolve() for p in candidates if p.is_file() and p.resolve().is_relative_to(repo.resolve())), None)
            if target is None:
                continue
            edges.append({"from": source.relative_to(repo).as_posix(), "specifier": specifier, "to": target.relative_to(repo).as_posix()})
            if target in seen or len(context) >= 128:
                continue
            seen.add(target)
            raw = target.read_bytes()
            text = raw.decode("utf-8", errors="replace")
            context.append({"file": target.relative_to(repo).as_posix(), "depth": depth + 1,
                            "bytes": len(raw), "lines": len(text.splitlines()),
                            "sha256": hashlib.sha256(raw).hexdigest(),
                            "imports": sorted(set(IMPORT.findall(text)))[:80]})
            queue.append((target, depth + 1))
    return context, edges


def audit(root: Path, output: Path) -> None:
    entries = []
    catalog = {row.split("|", 1)[0]: row.split("|") for row in CATALOG.splitlines()}
    repositories = sorted((p for p in root.iterdir() if p.is_dir()), key=lambda p: p.name.lower())
    missing = set(catalog) - {p.name for p in repositories}
    unknown = {p.name for p in repositories} - set(catalog)
    if missing or unknown:
        raise SystemExit(f"Catalog mismatch: missing={missing}, unknown={unknown}")
    for repo in repositories:
        name, source_list, capability, decision = catalog[repo.name]
        # `rg --files` is intentionally fast, but its traversal order is not a
        # stable part of its interface.  Sort every sampled collection before
        # slicing it so a second audit produces the same inventory on the same
        # checkout and meaningful diffs only contain actual source changes.
        files = sorted(
            f.replace("\\", "/")
            for f in run(["rg", "--files", "-g", "!node_modules", "-g", "!.git"], repo).splitlines()
        )
        package = repo / "package.json"
        pkg = json.loads(package.read_text(encoding="utf-8")) if package.exists() else {}
        licenses = sorted(
            f for f in files if Path(f).name.lower().startswith(("license", "copying"))
        )
        sources = []
        for relative in source_list.split(";"):
            source = repo / relative
            if "!" not in relative and not source.is_file():
                raise SystemExit(f"Missing source: {name}/{relative}")
            raw = source_bytes(repo, relative)
            lines = raw.decode("utf-8", errors="replace").splitlines()
            symbols = []
            imports = set()
            signals = []
            for i, line in enumerate(lines):
                if re.search(r"(?:export\s+(?:async\s+)?(?:function|class|const)|(?:async\s+)?function\s+\w|^\s*(?:command|event)\s+\w|^class\s|^def\s)", line):
                    symbols.append({"line": i + 1, "text": line.strip()[:200]})
                for specifier in re.findall(r'''(?:from\s*|require\s*\(|import\s*\()\s*["']([^"']+)["']''', line):
                    imports.add(specifier)
                if re.search(r"getResponseBody|requestWillBeSent|loadingFinished|redirectResponse|captureSnapshot|MutationObserver|attachShadow|shadowRoot|backpressure|highWaterMark|\.transaction\(|readable|boundary|rowSpan|colSpan|aria-labelledby|sourceMap|sourceMappingURL|JSON\.parse|eval\(|new Function|fetch\(|XMLHttpRequest|WebSocket|Content-Encoding|WARC-|abort\(|resolveImportMap|ExtraInfo|getProperties|PropertyDescriptor|globalLexicalScopeNames|getEventListeners|createObjectURL|revokeObjectURL|shaderSource|createShaderModule|WeakMap|MAX_|budget|limit|dispose|teardown", line):
                    if not line.lstrip().startswith(("//", "*", "#")):
                        signals.append({"line": i + 1, "text": line.strip()[:240]})
            sources.append({"file": relative, "lines": len(lines), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                            "symbols": symbols[:24], "imports": sorted(imports)[:80], "evidence": signals[:24],
                            "signalCount": len(signals)})
        context, edges = related_modules(repo, sources)
        tests = sorted(
            f
            for f in files
            if re.search(r"(?:^|/)(?:tests?|__tests__|spec)(?:/|$)|\.(?:test|spec)\.", f, re.I)
        )
        readmes = sorted(
            f for f in files if "/" not in f and Path(f).name.lower().startswith("readme")
        )
        docs = [{"file": f, "sha256": hashlib.sha256((repo / f).read_bytes()).hexdigest()} for f in readmes]
        manifests = []
        for parent in sorted({(repo / s["file"]).parent for s in sources}):
            while parent.is_relative_to(repo):
                candidate = parent / "package.json"
                if candidate.is_file():
                    if candidate not in manifests:
                        manifests.append(candidate)
                    break
                if parent == repo:
                    break
                parent = parent.parent
        package_context = []
        for manifest in manifests:
            meta = json.loads(manifest.read_text(encoding="utf-8"))
            package_context.append({"file": manifest.relative_to(repo).as_posix(), "name": meta.get("name"),
                                    "license": meta.get("license"), "engines": meta.get("engines"),
                                    "dependencies": meta.get("dependencies", {}), "scripts": meta.get("scripts", {})})
        entries.append({"repository": name, "commit": run(["git", "rev-parse", "HEAD"], repo),
                        "remote": run(["git", "remote", "get-url", "origin"], repo),
                        "fileCount": len(files), "packageLicense": pkg.get("license"),
                        "licenseFiles": licenses[:5], "capability": capability,
                        "decision": decision, "sources": sources, "relatedSources": context,
                        "localImportEdges": edges, "rootReadmes": docs, "packageContext": package_context,
                        "testFileCount": len(tests), "testExamples": tests[:8]})
    output.mkdir(parents=True, exist_ok=True)
    (output / "research-inventory.json").write_text(json.dumps({
        "method": "Local architecture/module assessment plus static inventory. Primary modules have symbols/imports/evidence; relatedSources are machine-inspected up to three local-import hops (128 context modules per repo). Root README hashes, nearest package dependencies/scripts, and test-file inventory are included. Repository test suites, entire histories and all transitive dependencies were not audited or executed. File counts exclude .git/node_modules. Suitability decisions are not general library quality scores.",
        "repositories": entries,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    primary_count = sum(len(e['sources']) for e in entries)
    context_count = sum(len(e['relatedSources']) for e in entries)
    table = ["# Yerli araşdırma repoları", "", f"{len(entries)} repo, {primary_count} əsas modul və avtomatik izlənmiş {context_count} əlaqəli modul. Commit, SHA-256, import əlaqələri, package asılılıqları və test inventarı `research-inventory.json` daxilindədir.",
             "", "Əsas modulların arxitektura qiymətləndirilməsi və avtomatik statik inventar aparılıb; bütün repo sətirlərinin əl ilə auditi və xarici repoların testlərinin icrası iddia edilmir. Qərarların səbəbləri [ayrıca qiymətləndirmədə](research-decisions.md) verilir.",
             "", "| Repo / commit | Baxılan modullar | Güclü hissə | Qərar |", "| --- | --- | --- | --- |"]
    for e in entries:
        paths = ", ".join(f"`{s['file']}`" for s in e["sources"])
        table.append(f"| {e['repository']} `{e['commit'][:12]}` | {paths} | {e['capability']} | {e['decision']} |")
    (output / "research-repositories.md").write_text("\n".join(table) + "\n", encoding="utf-8")
    print(f"Assessed {len(entries)} repositories; {primary_count} primary modules, {context_count} import-context modules; {sum(e['fileCount'] for e in entries)} repository files inventoried.")


if __name__ == "__main__":
    audit(Path(sys.argv[1]).resolve(), Path(sys.argv[2] if len(sys.argv) > 2 else "docs").resolve())
