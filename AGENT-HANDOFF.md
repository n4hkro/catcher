# AVIS Raw Capture — Agent Handoff & Inventory Specification

> Bu sənəd 1.x versiyasına aiddir. 2.0 üçün [cari təlimata](README.md) baxın.

> Historical handoff through 1.5.0. For current 1.8.0 sensitive-payload mode, limitations, corrections and field procedure see [DEEP-REVIEW.md](DEEP-REVIEW.md) and [README.md](README.md).

**Status:** static code review of `feat/raw-capture-tasktype-label-v1.5` / Raw Capture 1.5.0, 2026-12-01  
**Purpose:** define how a downstream coding agent should turn capture exports into a reliable AVIS/KARG extension specification.  
**Runtime status:** no live AVIS/KARG browser session was available during this review. Do not treat this document as proof that a route, selector, or endpoint was exercised in production.

## 1. What the export is — and is not

Raw Capture is a browser-observation tool. It records what the permitted Chrome session actually loads and what the operator actually opens or interacts with. It does not enumerate the entire backend, discover every permission-gated page, or prove that an unobserved endpoint exists.

The downstream agent must preserve three evidence classes:

- **observed** — directly present in a capture record or a downloaded client asset.
- **inferred** — deduced from a bundle, route definition, call-site, naming convention, or correlated event; include the evidence and confidence.
- **unknown** — not seen or not proven. Never fill this gap with a guessed endpoint, selector, enum, or request body.

A fourth useful state is **runtime-confirmed**: an observed item reproduced in a second safe session or explicitly verified in the portal UI. Keep that separate from a single observation.

## 2. Export structure

The popup exports:

- `avis_raw_inventory.json`: session metadata, ordered records and asset metadata. It does **not** embed the binary contents of assets.
- `avis_raw_capture.zip`: the JSON inventory plus raw downloaded files under `assets/`.

The JSON top-level shape is:

| Property | Meaning |
|---|---|
| `format` | `AVIS_RAW_CAPTURE_V1` |
| `exportedAt` | Export timestamp |
| `session` | Session id, portal origin, original tab id, explicitly approved extra origins, start/stop times and counters |
| `records[]` | One stored observation per record |
| `assets[]` | Metadata for raw client files in the ZIP |
| `policy` | Notes about intentionally omitted payload values |

A record wrapper contains an IndexedDB-generated `id`, `sessionId`, storage `time`, `frameId`, `tabId`, a redacted `page` path, optional `ingestSource` provenance metadata and the observation in `data`. `ingestSource: "main-world-bridge"` identifies page-world observations; it is not a cryptographic authenticity proof.

### Record kinds

| `data.kind` | Important fields | Interpretation |
|---|---|---|
| `dom-snapshot` | `reason`, `page`, `dom.nodes[]`, `tables[]`, `frames[]`, `scripts[]`, `stylesheets[]`, `resources[]`, `runtime` | DOM/control inventory and safe table-header metadata at one point in time |
| `user-interaction` | `event`, `time`, `target`, optional `form`, `control`, `key` | User action metadata; no typed field value |
| `route-change` | `via`, `path`, `time` | SPA history/hash transition |
| `network` | `transport`, `request`, `response`, `startedAt`, `durationMs` | Page-world Fetch/XHR, `sendBeacon`, or WebSocket/EventSource metadata |
| `browser-network-event` | `source`, `phase`, `requestId`, `method`, `resourceType`, `url`, `documentUrl`, frame/tab ids, headers, status/error | Chrome `webRequest` lifecycle metadata |

Unknown `kind` values must be preserved rather than discarded; a future capture version may add new record types.

### DOM nodes

A node may contain:

- `index`, `parentIndex`, `tag`;
- `attributes` (filtered and partly redacted);
- `visible`;
- optional `label`;
- optional `formControl`.

The snapshot is not a full HTML serialization. It does not contain arbitrary text nodes, data-cell contents, computed layout, pixel coordinates, full CSS cascade, or a complete accessibility tree. `tables[]` captures header labels and structural metadata only; it deliberately avoids copying table row values. Build control identity from several signals: `tag`, `role`, `data-testid`, `id`, `name`, safe `aria-*` attributes, label, parent chain, route and frame. Do not bind an automation to visible text alone.

### Network schemas

Fetch/XHR records contain endpoint metadata (origin, redacted pathname, query key names and inferred query value types), method, request-header names, an optional request-body descriptor, response status/MIME/header names and, for eligible JSON responses, a key/type schema.

The schema collector is intentionally lossy:

- maximum depth: 8 levels;
- maximum object keys: 200;
- array samples: first 4 elements, with duplicate schemas removed;
- JSON request/response inspection is stream-capped at 2 MB; response parsing is skipped when that cap is exceeded; XHR schema traversal has a node budget;
- payload values are not stored.

For JSON string bodies, the collector derives a schema. FormData/URLSearchParams retain field names only. Text bodies retain only encoding/length. Blob/ArrayBuffer retain type/size. The 1.3.0 Fetch hook also clones a `Request` object and derives a value-free schema for JSON and URL-encoded body content types, with a hard 2 MB stream-read cap. Multipart and binary Request bodies remain descriptor-only.

Browser-level request body records retain form field names and raw-part counts/byte lengths, not the raw values. In 1.4.0, parseable JSON raw bodies up to 2 MB also produce a bounded key/type schema; the raw JSON values are discarded and are never written to the export. Browser-level events still do not provide an API response-body schema. The bridge caps records at 2 MB, records at 3,000/minute, asset URLs at 300/minute, and its startup queue at 50 messages.

### Asset metadata

The ZIP's asset entries are indexed by URL, relative file path, MIME, byte count and capture time. Use the asset URL to map each file back to its originating script/style/resource. Do not assume every downloaded file is an application bundle: JSON, SVG, source maps and fonts may also be present.

## 3. Correlating API traffic correctly

1. Group `browser-network-event` records by `requestId` and retain each lifecycle `phase`. Expected phases include `before-request`, `before-send-headers`, `headers-received`, `completed` and `error`.
2. Do **not** assume page-world Fetch/XHR records share the browser `requestId`. There is no explicit shared identifier in the current implementation.
3. Correlate Fetch/XHR and browser events only as a best-effort join using method, origin, redacted path, timestamp, tab and frame. Mark such joins as inferred.
4. Deduplicate endpoint definitions by normalized `origin + method + path template`, but keep each observed call as a separate example.
5. Preserve query key names and type sets. Values are deliberately omitted.
6. Keep observed response statuses and schema variants separate; the same endpoint may return different shapes for empty, paginated, error or permission-dependent states.

For every API entry, record:

- normalized endpoint and exact observed method;
- transport(s) and evidence record ids;
- query keys and inferred types;
- request schema and known omissions;
- response status variants, MIME and response schema;
- triggering page/route, control/action and task type if observed;
- whether the call appears read-only or state-changing;
- confidence, first/last observation and caveats.

Never infer a mutation method or request body solely from a route name.

## 4. Recommended normalized output for the future agent

Keep the raw export immutable. Generate derived files separately:

| Derived file | Content |
|---|---|
| `site-map.json` | Route hierarchy, labels, route parameters, parent/child navigation and evidence |
| `pages.json` | Page states keyed by origin, normalized path, query-key set and role/session |
| `controls.json` | Buttons, links, tabs, menu items, filters, fields, table controls and stable selector candidates |
| `interactions.json` | Chronological action → resulting snapshot/route/network observations |
| `api-endpoints.json` | Deduplicated endpoint/method inventory |
| `api-contracts.json` | Request/response schemas and observed variants |
| `assets-index.json` | URL-to-file mapping, MIME, size and bundle/source-map relations |
| `task-rows.json` | Task type/status groups extracted from `data-row-key`, route and evidence references |
| `coverage.json` | Which routes, task types, statuses, menus, table states and roles were actually visited |
| `unknowns.md` | Missing evidence, unobserved branches and questions for the next work-device session |

Stable selector priority should be:

1. unique `data-testid` / stable application test attribute;
2. stable `id` or accessible role/name combination;
3. stable `name` plus control type;
4. a short, verified parent/child selector chain;
5. visible text only as a final fallback.

Every proposed selector must be checked for uniqueness in its captured DOM state. Record alternatives and the state in which the selector was seen.

## 5. Work-device capture playbook

Capture is manual exploration, not a crawler. Use an authorized account and only actions permitted by the organization. Prefer a test environment or safe read-only navigation. Do not submit, sign, approve, register, dispatch, delete, forward, or otherwise change business state merely to discover a button.

### Session A — application shell

1. Open the AVIS/KARG portal and note the exact HTTPS origin.
2. Start a Raw Capture session and confirm the initial `dom-snapshot` appears.
3. Capture the initial landing page, header, sidebar, breadcrumbs, status counters and visible tabs.
4. Open every top-level navigation item; record the resulting route and snapshot.
5. Open each submenu, accordion, dropdown, context menu and modal separately. Capture the open state, then close it and capture the return state.
6. Record hover and keyboard navigation where safe (Tab, Enter, Escape and arrow keys).
7. Scroll long pages to top, middle and bottom; wait for lazy-loaded sections and take snapshots.

### Session B — page and table states

For each route actually available to the account:

- capture default, empty and populated states where available;
- test search fields, safe filters, sort controls, page-size controls and pagination;
- record table column headings and whether the table is virtualized;
- open a row/detail view without committing a workflow action;
- capture validation messages only with non-sensitive test inputs and without submitting a live mutation;
- record loading, empty, error and success states if naturally encountered.

### Session C — task and document coverage

For every task type and status visible to the account:

- capture at least one representative list state and detail state;
- record the displayed task type/status labels and the corresponding route;
- observe attachment list metadata and ordinary read-only preview behavior only when allowed;
- distinguish "downloaded", "read", "in progress", "completed" and other server flags; do not assume they are equivalent;
- record each action's visible availability without activating an irreversible action.

A task type that does not appear in the current account is **unknown**, not unsupported.

### Session D — roles and permissions

If the organization authorizes multiple roles, capture each role in a separate session/export. Do not compare accounts by copying credentials or changing account state. Mark permission-dependent UI as role-scoped.

### Export and verification

1. Stop capture after completing one planned pass.
2. Export both JSON and ZIP before clearing the session.
3. Parse the JSON and verify the top-level format, session id, record count and presence of expected record kinds.
4. Check that browser request lifecycle events have coherent `requestId`/phase groups.
5. Check the ZIP for JS/CSS/map files and compare asset metadata with the actual entries.
6. Search the export for accidental names, tax identifiers, tokens or other confidential values before sharing it.
7. Only after successful verification, clear the session and begin the next origin/role pass.
8. Maintain a capture log: operator role, origin, route list visited, task types seen, start/end time, skipped actions and known gaps.

Do not delete a session before both exports are verified. The popup currently permits only one session at a time; export and clear it before starting a separate session.

## 6. Current implementation gaps to account for

These are code-review findings, not runtime test results. Their practical impact is described so the next implementation can prioritize them.

### P1 — cross-origin browser network visibility

The 1.3.0 branch adds a popup control for a user-initiated permission request to one exact, port-free HTTPS origin. Approved origins persist across sessions and are recorded in session metadata. The worker scopes browser request events to the original capture tab and retains cross-origin events only from explicitly approved request origins. Static resources from approved external hosts can be downloaded with `credentials: "omit"` so portal cookies are not sent to them. Page-world Fetch/XHR hooks can observe many cross-origin calls even before browser host permission is granted, subject to browser behavior.

**Remaining caveat:** wildcard host access is not requested. Add each required API/CDN origin explicitly, then refresh/revisit the page so the extension sees its resource entries again.

### P1 — Stop/resume and frame targeting

The 1.3.0 branch stores the originating `tabId` in the session. Page records, asset requests and browser request events are scoped to that tab. Stop, manual snapshot and start commands are posted to every matching frame in the original tab via `allFrames: true`.

A dedicated Resume button is still not implemented: after stopping, export the current session and clear it before starting a new one. The frame broadcast only reaches frames for which the extension has host access; cross-origin iframe internals remain unknown unless their origin is separately authorized and the scripts are configured for it.

### P1 — raw asset privacy and memory limits

Static assets are fetched by the extension worker using same-origin credentials. The extension intentionally includes JSON and source maps, which may contain internal configuration, private paths or user-specific information. The README warns about sharing, but the JSON export cannot itself show the contents of ZIP assets.

The 1.3.0 branch reads static assets as streams with a hard limit of the smaller of the remaining session budget and the 8 MB per-file limit. If a readable stream is unavailable, the asset is skipped rather than read through an unbounded `arrayBuffer()`. Downloads are serialized to avoid races in the aggregate byte counter. Asset IDs are URL hashes and ZIP paths are redacted with collision-resistant suffixes.

**Remaining follow-up:** provide explicit JSON/source-map capture choices and persist a structured list of skipped/failed assets with reasons. Raw source maps and JSON remain potentially sensitive.

### P2 — incomplete page-world network instrumentation

The 1.3.0 branch adds value-free `sendBeacon` metadata and bounded inspection of JSON/URL-encoded bodies supplied through a `Request` object. 1.4.0 also attempts value-free JSON schema extraction from browser-level raw request-body bytes. It still does not instrument ServiceWorker/SharedWorker fetch internals, every browser transport, or WebSocket/EventSource message payloads. Request and response values remain omitted; body schemas are capped and partial.

**Follow-up:** treat worker/service-worker traffic as separate coverage and rely on browser request events only when the proper host permission and original-tab context are present.

### P2 — UI semantics and delegated controls

The DOM snapshot records element structure and selected labels, not arbitrary text nodes or layout geometry. 1.4.0 captures HTML table/ARIA grid column headers only; arbitrary data-cell text remains omitted. The 1.3.0 click selector also recognizes `data-testid`, `data-action` and inline-click handler elements; custom controls without semantic or marker attributes can still be missed.

**Follow-up:** capture table headers separately (not personal row data), capture a limited ancestor chain for any real click without storing full row text, and optionally add safe geometry/accessibility metadata. Keep value redaction strict.

### P2 — postMessage bridge trust

The MAIN-world/isolated-world bridge still uses a predictable `window.postMessage` channel. The 1.3.0 version validates record shape/size, rate-limits records and asset URLs, and bounds the startup queue. However, page JS can still deliberately post a forged observation using the known channel. `ingestSource: "main-world-bridge"` marks that provenance but is not proof of authenticity. Treat these records as page-provided observations, not cryptographically authenticated facts. Browser `webRequest` records are produced in the extension worker and provide a separate transport-level trace.

### P2 — coverage and redaction boundaries

Path redaction is heuristic (UUID-like, 7+ digit numeric and long opaque segments). Short identifiers and identifiers embedded in unusual path shapes can remain. UI labels and safe-looking attributes can contain personal or tax data. A route snapshot also does not enumerate every server route or every role.

**Follow-up:** add configurable sensitive-pattern redaction and a local export review step. Preserve the original raw capture locally, but generate a sanitized handoff export for an agent.

### P3 — other useful observability

The current implementation does not collect a full accessibility tree, computed CSS/layout, screenshot, inline script source, complete table contents, or every framework event handler. WebSocket/EventSource message payloads are intentionally omitted. Resource Timing is a browser performance view, not a complete network log.

**Follow-up:** consider these only when they materially improve the agent's task; broader instrumentation increases privacy, performance and maintenance risk.

## 7. Practical completeness target

Do not define success as "all site data captured." Use a measurable coverage target:

- every route visible to the authorized role has a captured page state;
- every visible navigation item has an observed destination or is explicitly marked non-navigation;
- every visible actionable control has a label, stable selector candidate, state and observed effect (or is marked untested);
- every observed API call has method, normalized endpoint, transport, triggering context and available request/response schema;
- each browser-level request lifecycle group is preserved and deduplicated;
- every asset has URL/MIME/size/path metadata, and the ZIP's file list matches it;
- every task type/status seen in the UI is represented in the coverage matrix;
- unobserved routes, roles, task types, states and operations remain explicitly unknown.

This produces an honest, reusable specification that an agent can implement against without inventing behavior.

## 8. Raw Capture 1.3.0 implementation delta

The hardening branch adds the following behavior on top of the 1.2.0 baseline:

- Session metadata persists the originating browser \`tabId\` and the exact approved HTTPS origins.
- UI capture records, asset requests and browser-level request events are scoped to the original tab. Switching to a second AVIS tab should not silently mix its activity into the current export.
- The popup supports explicit host approval for one exact HTTPS origin at a time. It never asks for an all-host wildcard permission. Approval is persisted for later sessions and is visible in the popup.
- Approved external static resources are fetched with credentials omitted. Portal credentials are not forwarded to an external CDN/API host.
- Asset streams are capped while reading: at most 8 MB per asset and at most the remaining 100 MB session budget. Asset requests are serialized; if the response stream is unavailable, the asset is skipped rather than read without a bound.
- Fetch inspection covers JSON and URL-encoded bodies supplied through a \`Request\` object as well as \`init.body\`, subject to a 2 MB cap. \`sendBeacon\` endpoint and body metadata are observed without values.
- Hash-router location and query-key metadata are included in route snapshots. Custom click candidates include \`data-testid\`, \`data-action\` and inline click-handler attributes.
- JSON schema traversal has a recursion node budget; the page bridge limits record size, event rate, asset URL rate and its startup queue.

### Re-test requirements before relying on an export

These changes have passed a static JavaScript syntax check in the GitHub branch, but have **not** been tested in a live AVIS/KARG browser session. On the work computer, verify:

1. The correct \`tabId\` appears in the session metadata and switching tabs does not mix records.
2. A known API host is added as an exact origin before capture; its request phases appear only after revisiting that page.
3. An external API/CDN static resource downloads only after explicit approval and is marked as fetched without credentials.
4. A request constructed as \`new Request(url, {method: "POST", headers: {"content-type":"application/json"}, body: ...})\` yields field/type schema but no field values.
5. A response without \`Content-Length\` that exceeds 2 MB is marked skipped; the original page request still resolves normally.
6. Stop and manual snapshot target the original tab's eligible frames after switching the active tab.
7. ZIP opens successfully, asset filenames are unique, and exported record/asset counts match the popup.

Treat any failed check as an unknown/bug, not as a reason to invent portal behavior. Do not run business-state-changing actions to validate capture instrumentation.


### Offline normalizer

\`analyze-export.cjs\` converts \`avis_raw_inventory.json\` into the derived files listed in section 4. Run it with Node.js:

\`\`\`bash
node analyze-export.cjs avis_raw_inventory.json avis-agent-inventory
\`\`\`

The normalizer does not execute bundles or send network requests. It builds endpoint templates from observed methods/paths, retains schema variants and evidence IDs, produces selector candidates (not validated selectors), and marks 5-second interaction-to-network correlation as inferred. To keep large exports manageable, it retains at most five later snapshot IDs and forty later network record IDs per interaction; a \`truncated\` flag indicates that the evidence window contained more.


The generated \`site-map.json\` also contains \`navigationLinks[]\` extracted from observed anchor \`href\` attributes (source route → target origin/path). This is an observed link target, not proof that the target was successfully opened. Button-driven route transitions are still represented as separate route/interactions evidence and should not be promoted to a certain parent-child edge without confirmation. Endpoint method labels are conventions: a GET may still have unusual side effects and must not be assumed safe solely from its verb.


## 9. Raw Capture 1.4.0 additions

- DOM snapshots include `tables[]`: visible HTML table/ARIA grid metadata, column header text, safe attributes, visible row count and a virtualization hint. Arbitrary table cell values are not captured.
- Route snapshots include query parameter type maps for ordinary and hash routes. Query values are omitted.
- The browser `webRequest` request-body descriptor attempts bounded JSON parsing for raw bodies up to 2 MB and persists only a key/type schema. Unparseable, binary or oversized bodies remain length/type metadata only.
- The offline normalizer extracts `data-row-key` task types/statuses from all DOM nodes before filtering for interactive controls. It adds `task-rows.json`; grouped observation counts can repeat across snapshots and are not unique task counts.
- The separate root extension adds passive green lower-case taskType labels on task rows when its popup is opened on `/member/tasks`. This is a UI-only addition and is not part of the Raw Capture extension.

Static syntax checks passed for the modified JavaScript sources in this branch. Browser runtime testing is still outstanding. A runtime export must be inspected to verify that table metadata, request schemas, badge placement, and observer behavior match the live portal.


## 10. Seed API flows found in the existing root extension source

This is a **source-code inventory of the current root `console.js`**, not a claim that these are all AVIS APIs. Keep these entries tagged `source-static` until the Raw Capture extension observes the corresponding call in a live session. Path IDs below are placeholders; actual IDs and values are intentionally not copied into this document.

| Task type / purpose | Method | Path template | Notes |
|---|---|---|---|
| AdminDocReview task context | GET | `/api/task-management/public/v1/task/{taskId}` | The response is used to read `task.taskNumber`; the root code does not assume taskId equals taskNumber. |
| AdminDocReview actions | GET | `/api/order/public/v1/tasks/adminDocReview/{taskNumber}/actions` | Reads `reviewComplete`; `sendForReaders` is not invoked. |
| AdminDocReview status | GET | `/api/order/public/v1/tasks/exec/review/{taskNumber}` | Dedicated review/downloaded status query. |
| ExamineDoc (KARG) read/download status | GET | `/api/karg/public/v1/incoming/tasks/exec/{taskId}/readTaskInfo` | Distinguishes `downloaded` from `isRead`. |
| IntDocExamine status | GET | `/api/internal/public/v1/tasks/acquaintce/{taskId}` | Separate internal-task status route. Preserve the exact spelling `acquaintce` found in source. |
| OutDocExamine status | GET | `/api/outgoing/public/v1/tasks/acquaintance/{taskId}` | Separate outgoing-task status route. |
| AdminDocReview attachment list | GET | `/api/order/public/v1/primary/{documentId}/attachmentFiles` | Attachment metadata, then file storage for the binary. |
| ExamineDoc attachment list | GET | `/api/karg/public/v1/incoming/documents/{documentId}/attachmentFiles` | KARG incoming attachment metadata. |
| IntDocExamine attachment list | GET | `/api/internal/public/v1/documents/{documentId}/attachmentFiles` | Internal document attachment metadata. |
| OutDocExamine attachment list | GET | `/api/outgoing/public/v1/documents/{documentId}/attachmentFiles` | Outgoing document attachment metadata. |
| Attachment binary | GET | `/api/file-storage/public/v2/file?fileId={fileId}` | Uses `Accept: */*`; binary is downloaded by the root assistant, not by Raw Capture. |
| AdminDocReview main attachment downloaded flag | PUT | `/api/order/public/v1/tasks/review/downloaded/{taskNumber}` | Current source sends no body; then polls the GET status route for `downloaded=true`. |
| AdminDocReview read completion | PUT | `/api/order/public/v1/tasks/review/complete/{taskNumber}` | Body shape in source: `{ "comment": "" }`; only sent when the actions response has `reviewComplete === true`. |
| ExamineDoc mark as read | POST | `/api/karg/public/v1/incoming/tasks/exec/{taskId}/markAsRead` | Body shape in source: `{ "comment": "" }`; only after attachments succeed and server reports `downloaded=true`, followed by verification of `isRead=true`. |

The current root helper attaches `Authorization`, `x-authorization`, `X-Request-Id` and `Accept` headers to GET requests. The bearer token is read from the page's `localStorage["aztax-jwt"]`; request IDs are generated through the portal's Webpack runtime module. These are runtime credentials: **never copy token values or request IDs into an inventory, issue, log, or agent prompt**. Raw Capture records header names only and deliberately omits credential values.

Important distinctions for the future agent:

- A successful local file download does not itself prove the portal's server-side `downloaded` flag is true.
- `downloaded` and `isRead` are separate states; do not treat them as synonyms.
- The root code has a narrow read-status policy for AdminDocReview and ExamineDoc. It does not establish equivalent mutations for IntDocExamine or OutDocExamine.
- A GET label is not proof that an endpoint is side-effect-free. Re-verify effects and permission requirements in an authorized test context before automation.
- Do not infer additional methods, request bodies, role access, or endpoint families from these templates. Add them only with evidence records from Raw Capture or explicit source call sites.


## 11. Raw Capture 1.5.0 update

- Static asset discovery now also considers extensionless URLs when Resource Timing identifies the initiator as script or css, or when the URL is referenced by a script, stylesheet, module-preload, or script-preload element.
- The worker still requires an explicitly approved HTTPS origin and a supported static MIME type. API, file-storage, download, and attachment paths remain excluded. Query strings are removed from stored asset URLs and fetch candidates, matching the existing privacy policy.
- The page raises the Resource Timing buffer to 2,000 entries at capture start. This reduces loss of later-loaded SPA chunks but does not guarantee all resources will fit if a page loads more than that.
- The taskType badge is owned by the root AVIS extension, not Raw Capture. The label is now placed in the first non-selection table/grid cell with useful text, so a leading checkbox column does not swallow the badge.
- No live portal session was available for this static review. Validate script/style asset retrieval, MIME rejection, checkbox-column placement, React rerenders, and task rows whose keys are only exposed through framework props on the work device.

The raw export must remain local until reviewed. Never commit captured inventory JSON, source maps, screenshots, or raw runtime assets to this repository unless they are separately approved for storage there.
