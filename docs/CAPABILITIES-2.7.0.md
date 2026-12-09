# Capability and guard matrix (2.7.0)

This is the current 2.7.0 matrix. The historical 2.6.0 and 2.6.1 reports remain available for comparison.

2.7.0 adds shared fair write admission, bounded event coalescing, Storage Bucket change metadata, explicit transport payload state and resumable ZIP64 volumes. These additions preserve the existing origin, tab, frame, document and permission boundaries.

| Surface | Collector / API | Current representation | Remaining gap |
| --- | --- | --- | --- |
| Events and writes | EventJournal, FairScheduler, IndexedDB journal | Same-document batches up to 64; four shared write lanes; bounded pending queue; event order and document retained | Queue overflow is an explicit loss under sustained producer pressure |
| HTTP and streams | Network, response spool | Headers, redirects, upload/response bodies, incremental hashes and partial prefixes | Browser-unavailable or over-limit bodies remain partial/unavailable |
| Storage | page-state, native observer, CacheStorage, OPFS, CDP Storage | Read-only web storage/IDB/cache/OPFS plus active Storage Bucket metadata and named bucket cache reads | No pre-existing bucket enumeration; bucket IDB/OPFS bytes unsupported |
| Runtime and native | Runtime, listeners, Blob/shader hooks | Runtime descriptors, listeners, Blob bytes, GLSL/WGSL strings; native call receiver/return/error preserved | Heap/private framework stores and heavy GPU command capture unsupported |
| Transport | CDP WebTransport events, RTCDataChannel send metadata | Created/connected/closed and successful outbound byte count with `payload: not-observed` | No WebTransport datagram/stream body; no WebRTC receive/payload bytes |
| Frames and tabs | Target, frame proof, all-tabs scope | Proven security origins, inherited frames, target/session/tab provenance | Opaque/foreign/unavailable frames are reported as excluded |
| Export | JSON, compact/compatibility ZIP, ZIP64 volumes | Streaming export; optional 64 MiB source-byte volumes; receipt chain; independent assembler | Physical disk/power-loss testing and WACZ/replay are outside this release |
| Analysis | CLI JSONL and offline parsers | Paged/streamed metadata and original content hashes | Parser-specific CPU/RAM budgets remain separate from capture storage |

## Guard inventory

| Guard | Protects / possible loss | Visibility |
| --- | --- | --- |
| 16 MiB / 2,048 pending event journal | MV3 worker memory and IDB transaction pressure; newest producers can be rejected when full | Diagnostic and session loss counters |
| Four shared write lanes, capacity 2,048 | Fairness across tabs and bounded concurrent writes | Soak transaction metrics and queue state |
| 64 events per same-document batch | Transaction overhead while retaining row identity | Journal rows preserve each original event |
| 128 tracked buckets per target | Metadata explosion | Bucket metadata is marked incomplete/unsupported inventory |
| Per-operation body/resource limits | RAM, parser and browser response protection | Partial, oversize, unavailable and loss states are distinct |
| 64 MiB volume source-byte target | Restartable files and bounded write memory | Per-part receipts and checkpoint; assembler verifies actual bytes |

The aggregate session byte/file/event ceilings removed in 2.6 remain removed. Disk quota, browser API limits, physical media failure and producer-side overload are real boundaries; `unlimitedStorage` is not an infinite-disk guarantee.
