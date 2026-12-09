# Catcher 2.7.0 audit

This report records the 2.7.0 implementation and the checks run against this working tree. It does not replace the 2.6.1 report.

## Fixed findings

| ID | Priority | Finding and trigger | Change | Evidence |
| --- | --- | --- | --- | --- |
| C27-01 | P1 | Twenty debugger collectors writing small diagnostics concurrently could race IndexedDB transactions. The retained 2.6.1 replay rejected 544 of 800 observations. | A shared four-lane fair write scheduler and a bounded, same-document event journal batch writes while preserving event order, document and timestamp. Durable response chunks and debugger assets use the same admission path. | `tests/capture-backpressure.test.ts`: 20 tabs, 800/800 rows; `.local/verification-2.7.0/baseline-unit-with-regression.log` |
| C27-02 | P2 | Storage Bucket data was absent from the capture model. | Origin/document-fenced CDP Storage Bucket change tracking retains partition key, bucket identity and lifecycle metadata. Named bucket CacheStorage is read only after a CDP event identifies an existing bucket. | `tests/storage-buckets.test.ts`; deep Chromium test; browser limitation recorded below |
| C27-03 | P2 | WebTransport and WebRTC transport observations could be confused with body capture. | Transport evidence explicitly carries `payload: "not-observed"`. WebTransport lifecycle events are retained; the native WebRTC DataChannel hook records successful outbound byte counts without reading payload or receive streams. | `tests/transport.test.ts`; browser support matrix |
| C27-04 | P1 | A large export had no restartable, independently checkable volume path. | Optional directory export writes closed ZIP64 volumes capped by source bytes, with SHA-256 chain receipts and checkpoints. `cli/assemble.ts` verifies receipts, ZIP CRCs, ordering, fragments and final hashes independently. | `tests/multipart.test.ts`; `npm run assemble -- VOLUMES_DIRECTORY EMPTY_OUTPUT_DIRECTORY` |

## Verification

- `npm ci` completed without dependency changes; `npm audit --audit-level=high` reports zero vulnerabilities.
- `npm run lint`, `npm run typecheck` and `npm test` pass. The unit suite has 92 tests.
- `npm run test:browser` passes 11/11 Chromium tests using the bundled Playwright Chromium `159.0.8154.6`. The official Chrome for Testing Stable metadata checked during the audit is `159.0.8154.59`; these are separate version labels.
- The current 20-tab soak ran for 120 seconds: 3,400 fixture requests, 3,402 HTTP observations, 3,401 complete bodies and one expected partial endless response. Stop took 2.02 seconds; no write transaction failed. Working set samples were about 2.44–2.51 GiB across 29 browser processes; p50/p95 sampled commit lag was 11.9/68.7 ms. The 600-second 2.6.1 soak remains historical and recorded overload observations; a longer 2.7.0 run is not claimed.
- The synthetic export benchmark passed 128 entries and 134,348,518 output bytes at about 33.4 MiB/s. It is not a browser memory or disk-full test.
- The 2.6.1 storage stress report remains the available 10,000-asset/1,010,000-event/1 GiB+ evidence. It predates the 2.7.0 scheduler and transport changes, so it is not relabelled as a fresh 2.7.0 run.

## External and deliberate limits

Chrome's CDP Storage domain has no command to enumerate buckets that existed before tracking began. The extension therefore records only bucket lifecycle events delivered while tracking is active; it does not create or open a bucket to manufacture evidence. Bucket IndexedDB and OPFS byte capture is unsupported. In the real browser fixture, a default bucket lifecycle event was observed, while the named bucket/cache pair was not consistently delivered by Chrome; the test asserts only the metadata that was actually observed.

The CDP schema exposes WebTransport creation, handshake and close but no datagram or stream body. WebRTC receive data and payload bytes remain unobserved. GPU command buffers, textures and worker OffscreenCanvas capture remain outside the bounded shader/resource capability. Physical disk-full, power-loss and complete browser lifecycle matrices were not run. Resumable volume recovery is fault-injected at the writer/receipt layer; a physical volume disappearance after a closed part is detected by its receipt hash but was not simulated with power loss.

The 20-tab result lowers write contention but does not prove lossless operation at every high-load profile. Queue overflow remains explicit and producers that cannot be paused can still report losses. The stress and soak disposable profiles were retained under `.local` because environment policy blocked automatic recursive cleanup; they are not release inputs.

## Release

The unpacked extension is `.output/chrome-mv3/`. The versioned package is `dist/catcher-2.7.0-chrome.zip`; release integrity is recorded in `docs/verification-2.7.0.json`. Existing 2.6.x packages remain untouched.
