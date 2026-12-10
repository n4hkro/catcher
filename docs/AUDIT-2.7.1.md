# Catcher 2.7.1 audit

This audit covers the supplied 2.7.0 session ZIP and the changes made in this checkout. The original archive was read without extracting or modifying it; the detailed, content-minimized measurements and source script are retained locally under `.local/audit-2.7.1/`.

## Supplied archive

The 445,406,284-byte archive contains 21,016 entries and expands to 1,937,915,961 bytes. Its session is marked completed and contains 502,033 records, 10,583 unique stored assets (332,263,534 bytes), and 115 tab records. The export has large but expected repeated compatibility views: `records.jsonl` and `inventory.json` are about 466 and 470 MB respectively. The checks found no CRC failures, duplicate or unsafe paths, missing referenced assets, asset size/hash mismatches, dangling assets, or unfinalized write-journal rows. Counts in `coverage.json` match the event records.

The archive is intact, but some captures are explicitly incomplete. Its 2,388 HTTP observations include 2,203 captured, 4 partial, 43 unavailable, 133 failed, and 5 that were still labelled pending at stop. It also records 9 producer sequence gaps, 4 interrupted assets, 111 failed renderer recovery attempts, 430 script-read errors, and repeated missing-frame errors for accessibility/storage snapshots. Ninety-eight renderer misses say the resource was not cached. Those historical gaps cannot be reconstructed from the ZIP; a future recapture may still need the relevant page and its original session permissions.

## Fixed findings

| ID | Finding | Change | Verification |
| --- | --- | --- | --- |
| C271-01 | Deletion awaited every record and file in a single user action. A large session could time out; a partial run looked like a retained session that needed another manual delete. | Persist a deletion intent and per-phase progress, remove records and files in atomic bounded pages, and continue from the MV3 worker with a periodic Chrome alarm. The popup reports progress and retryable errors; closing it does not cancel deletion. Chunk data is removed before its owning asset/journal row. | `tests/deletion.test.ts`; Chromium restart-and-close test in `tests/browser/deletion.test.ts`. |
| C271-02 | Export and deletion had no shared lifecycle lock, so they could read and remove the same session concurrently. | Regular and multipart exports take a shared session lock; deletion intent and each delete page take its exclusive lock. New exports also recheck the persisted session before reading. | Export, multipart, cancellation, deletion, and browser tests. |
| C271-03 | Finishing an all-tabs session could leave a still-open tab labelled `capturing` in the saved session. | Mark any remaining starting/waiting/capturing tab as completed when the capture stops. | Session completion and popup browser lifecycle tests. |
| C271-04 | Tab/frame navigation queued CDP source and snapshot reads could run after their execution context disappeared. | Gate queued script/style reads and per-frame snapshots on current contexts, sheet IDs, frame revisions, and the live target. Superseded work is discarded without recording it as a fresh content failure. | Capture job, navigation, frame authorization, and deep Chromium tests. |
| C271-05 | Requests still open when capture stopped were exported with `responseBodyState: pending`, making a completed session appear to have an unfinished observation. | Mark the exchange unavailable at the stop boundary and include an explicit stop reason. | `tests/network.test.ts`; deep browser export tests. |
| C271-06 | Unsupported response streaming and a request that had already finished looked identical in diagnostics. | Reserve the capability diagnostic for unsupported methods; report other stream-start failures as informational observations. Release a late stream start if its request already ended. | `tests/deep-additions.test.ts`; deep Chromium tests. |
| C271-07 | A failed or unacknowledged content-script batch could be discarded while its sequence number advanced, producing permanent batch gaps. | Retain the same receipt sequence until a batch is acknowledged, then retry it in order; report queue overflow explicitly. | Unit tests, including the retained twenty-tab write regression. |
| C271-08 | Refreshed Storage Bucket tracking could race event handling or emit duplicate lifecycle rows; the export search could retain an old numeric cursor after changing sessions. | Recheck frame identity after the browser read, preserve the active tracking record without replaying duplicate bucket values, and reset pagination on session changes. | Bucket, inspect-page, and browser tests. |
| C271-09 | A refused IndexedDB delete or concurrent OPFS iteration could make temporary-export cleanup skip files or report success after an error. | Enumerate file names before deleting, collect per-entry failures, and display the failed cleanup instead of claiming it completed. | Temporary-export Chromium test and cleanup code review. |
| C271-10 | Stop/snapshot failures caused by stale frame requests obscured genuine capture gaps; worker registration failures lacked detail. | Skip failures from superseded frames and record the actual worker error for current failures. | Diagnostic, frame and browser tests. |
| C271-11 | The lockfile included vulnerable `css-what` 8.0.0, a transitive development/build dependency. | Update only that package to 8.1.0; `npm audit` now reports zero vulnerabilities. | `npm audit`; full unit and Chromium suites after the update. |

## Verification

- `npm run lint`, `npm run typecheck`, all unit tests, and the complete Chromium extension suite are recorded in `verification-2.7.1.json`.
- The browser deletion regression creates 6,001 records and 300 binary chunks, starts deletion, closes the panel and service worker, then verifies the alarm-restored worker deletes only the selected session and its data.
- `npm audit` reports zero vulnerabilities after the transitive dependency update.
- The supplied ZIP was fully streamed and checked for CRC and file-hash integrity. It was not expanded to disk or copied into the source repository.

## Limits

Unavailable resources, missing browser-held response bodies, closed documents, browser quota failures, per-capture inspection budgets and the recorded DOM mutation/subtree budgets represent data the supplied session did not save. Source fixes make future failures visible, retain queued events, and avoid stale reads; they do not recreate bytes that were never captured. This audit did not log in to the government portal or create another capture of the user's account. Physical disk-full and power-loss testing were not performed.

Downloaded ZIP/JSON files are ordinary files in the chosen download location and are separate from the session's IndexedDB data. The session delete confirmation makes that distinction explicit; it cannot delete files the browser has already downloaded.

## Release

The unpacked extension is `.output/chrome-mv3/`. The 2.7.1 package is `dist/catcher-2.7.1-chrome.zip`; package contents, CRCs, manifest and source fingerprint are recorded in `verification-2.7.1.json`.
