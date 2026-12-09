# Capability and guard matrix (2.6.0)

2.6.1 addendum: the collector/API rows below remain the capture contract. Recovery freezes durable intents and fences late writes; save transactions recheck permission before commit. Popup adds optional duration/content thresholds and disk-stream/bounded-response policy. Inspector searches the whole journal in pages and cleans only unlocked temporary exports. Large deletion commits bounded pages and can resume. New evidence is in `AUDIT-2.6.1.md`; 2.6.0 results remain historical.

2.7.0 addendum: one fixed baseline burst lost 544/800 observations when 20 debug targets independently opened IDB transactions; global fair admission plus bounded event coalescing now preserves this reproduction. Storage Bucket name/partition/quota/durability and its existing CacheStorage contents are added only where existing CDP metadata is observable; bucket IndexedDB/OPFS bytes remain unsupported and no bucket is created. WebTransport lifecycle and outbound DataChannel byte counts have an explicit `payload:not-observed` state; no WebRTC receive/body claim. Optional ZIP64 volumes use per-part hash receipts/checkpoint and the independent `npm run assemble -- VOLUMES_DIRECTORY EMPTY_OUTPUT_DIRECTORY` verifier. Final current results and the current matrix are in `AUDIT-2.7.0.md` and `CAPABILITIES-2.7.0.md`.

States describe evidence per observation: captured / partial / not-observed / not-supported / not-permitted / failed. An absent feature is not a loss. All deep APIs require user-started capture, optional host permission and debugger permission. Minimum declared Chrome 158 (125 attach/inherited-frame experiments failed); browser version results are in verification. Source URL labels never establish permission.

| Surface | Collector / API | Availability and representation | 2.6 change / evidence / remaining gap |
| --- | --- | --- | --- |
| Tabs/navigation | background, webNavigation/webRequest/Target | Existing/new permitted web tabs, SPA/reload, raw event metadata | Scope selector, tab provenance, explicit restart gap; all-tab fixture. BFCache/discard/prerender matrix open |
| DOM/UI | document, DOMSnapshot, Accessibility | Observed DOM/transient mutations, open/closed shadow via supported paths; derived DOM/layout/AX | Inherited frame proof repaired; frame/browser fixtures. DOM limits and unrendered virtual rows remain partial |
| CSS/visual | CSS, page snapshot/screenshot | Browser stylesheet text, dynamic events, computed fields, MHTML/PNG | Original CSS precedes map fetch; blocked-map unit. Exhaustive adopted stylesheet/CSSOM semantics open |
| Scripts/workers/WASM | Debugger, Runtime, source maps | Observed script source and WASM bytecode; map embedded originals separately derived | Transient script priority, queued maps. Early worker native hooks still have a gap after resume |
| HTTP | Network + ExtraInfo + response spool | Observed headers, upload representations, cache/redirect/range metadata, decoded body | Chunks and incremental hash; 12 MiB soak fixture; incomplete body marked partial. Non-stream API operations bounded |
| WS/SSE/NDJSON | Network stream events / streamResourceContent | Text/binary frames, named events, observed fetch bytes | Disk-backed bodies; message-by-message HAR. WebRTC/WebTransport payload `not-observed`; WebTransport lifecycle and outbound DataChannel length only |
| Storage | page-state/native/resources/file-system / Storage CDP domain | Readonly web storage/IDB/cookies/CacheStorage/OPFS, typed JSON and original files; existing bucket metadata and bucket CacheStorage | Inherited snapshot; rolling live safety windows. Snapshot consistency partial; bucket IDB/OPFS unsupported |
| Runtime/framework | runtime-state/listeners | Own descriptors/lexicals and callback/script/node relations | Existing tests retain getter/proxy safety. Closure/heap/backend source and framework-private stores not claimed |
| Images/graphics | generated/native | Blob/data/current DOM resources, canvas PNG, literal GLSL/WGSL | Preserved capture and byte tests. Heavy GPU commands/textures/worker OffscreenCanvas remain not-supported |
| Media/binary | network and offline assets | Loaded ranges/segments; parser metadata derived from original bytes | Large raw capture independent of parser size; subprocess limits. Unrequested media/DRM not observed |
| Structured data | document + offline parsers | Visible tables/forms, embedded declarations, captured JSON/XML/binary | All assets hashed; no first-1000 cutoff; child-process parser. Parser schema guesses remain labelled derived |
| Analysis/export | inspector/CLI/ZIP/HAR/WARC/volume assembler | Original content-addressed files plus relations and evidence | Paged GUI, JSONL, disk sort, ZIP64, compact/compatibility, cancel; independent resumable ZIP volumes and verified assembler. No WACZ/replay or indexed global-search service |

## Guard inventory

Machine inventory: `.local/verification-2.6.0/limits-inventory.txt` (regex search of source and CLI; captures numeric slices and named limits, not a formal proof that every dynamic bound was found).

| Guard | Protects / possible loss | Continued paging/spooling and visibility |
| --- | --- | --- |
| No aggregate session byte/file/event cap | Disk capacity/IO is the actual boundary | IDB counters/journal + paged read; errors reject; stress proves finite scale only |
| 256 pending IDB transactions / 20-second transaction deadline | Prevent browser queue growth and indefinitely blocked IO | Rejection is an explicit storage failure; atomic abort leaves receipts/counters unchanged and committed prefixes intact |
| 256 KiB durable chunk | Transaction clone/memory | Arbitrarily many sequential chunks, prefix recovery |
| 8 MiB whole CDP/developer-tools asset; 64 MiB archive; 16 MiB screenshot | APIs deliver whole payload | Streams bypass response total; other oversize operations report unavailable/size, do not claim capture |
| 2 MiB CDP target, 128 MiB global reservations | Browser network buffer allocation | New targets may lack network body capture and report capability; domain/native/browser RAM remains additional |
| Four global work slots / 2048 queue; local 64 task/1024 pending; 32 streams | Concurrent API and worker memory | Round-robin by tab; overload reports loss/partial; cannot pause browser producers |
| 16 MiB stream queued bytes; 8192 fallback chunks | Buffered/racing CDP stream events | Durable spool removes total response ceiling; fallback remains bounded and partial |
| 14000 DOM nodes, 48 nodes/message, 24 samples/batch, 2048 queue | Content message size/CPU | Batching/retry/receipt; mutation/root-discovery limits still report incomplete capture |
| URL 8192; headers 128×8192; text/name/props/arrays bounded in protocol | Untrusted messages and payload allocation | Truncated metadata is not full original; original bodies remain separate. Uniform per-field truncation indicators remain open |
| Storage 4 MiB total/snapshot, 1 MiB value, 5000 records, 6 sec | Page API work and transaction duration | Typed truncation markers; later snapshots are new observations, not full paging continuation |
| Cache/resource/OPFS inventory 1000; native file/window 128, 8 MiB/sec | Page/read work and overload | Cache paging within operation; live windows renew; inventory continuation beyond guard open |
| Source maps 128, exported embedded sources 5000, source registry 1000 | Map fetching/analysis and in-memory source metadata | Captured scripts continue beyond registry; diagnostic for omitted registry; long-session map registry eviction open |
| Runtime depth8/512 objects/8192 props; 4096 listeners | Getter-free descriptor traversal CPU | partial markers, no automatic heap/closure traversal |
| Parser 32 MiB input, 256 MiB child heap, 20 seconds; decompression budgets | Untrusted offline parsing | Every original still streamed/hashed; too large parser returns explicit budget result. The library inspect helper remains available for trusted callers; the CLI uses the bounded child process |
| Legacy inventory JSON 384 MiB | Whole JSON.parse | New archive directory/JSONL path streams all rows; users must choose that path for large sessions |
| 100 inspector results / 64 asset DB rows / 256 event DB rows | DOM and memory | Next page / sequential generator; 2.6.1 searches all records with cancellation and progress |
| Optional positive duration/content threshold; null = absent | User-selected graceful stopping | No default total; unfinished committed bytes included; accepted work can overshoot. Metadata/export overhead excluded. Alarms/recovery cover a closed popup |
| 128 deleted rows per transaction | Transaction deadline and restartability | Durable deletion intent blocks export; retry continues until rows/chunks are removed |

Standard and research references are recorded in the integration decision. Protected browser surfaces and opaque origins are not bypassed.
