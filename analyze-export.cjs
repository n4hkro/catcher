#!/usr/bin/env node
"use strict";

/*
 * Offline normalizer for AVIS Raw Capture JSON exports.
 * Usage: node analyze-export.cjs avis_raw_inventory.json [output-directory]
 * No network requests. Does not read or execute captured JavaScript assets.
 */

const fs = require("node:fs/promises");
const path = require("node:path");

const input = process.argv[2];
const outputDir = process.argv[3] || "avis-agent-inventory";

if (!input) {
  console.error("Usage: node analyze-export.cjs avis_raw_inventory.json [output-directory]");
  process.exit(2);
}

function unique(values) {
  return [...new Set(values.filter(v => v !== undefined && v !== null && v !== ""))];
}
function cleanRoute(page) {
  return {
    origin: page?.origin || null,
    path: page?.path || "/",
    hashRoute: page?.hashRoute || null,
    queryKeys: unique(page?.queryKeys || []),
    queryParamTypes: page?.queryParamTypes || {},
    hashQueryKeys: unique(page?.hashQueryKeys || []),
    hashQueryParamTypes: page?.hashQueryParamTypes || {}
  };
}
function routeKey(route) {
  return [route.origin, route.path, route.hashRoute || "" , [...route.queryKeys].sort().join(","), [...route.hashQueryKeys].sort().join(",")].join("|");
}
function selectorCandidates(node) {
  const a = node.attributes || {};
  const out = [];
  if (a["data-testid"]) out.push({ priority: 1, type: "data-testid", value: a["data-testid"], selector: '[data-testid="' + String(a["data-testid"]).replace(/"/g, '\\"') + '"]' });
  if (a.id) out.push({ priority: 2, type: "id", value: a.id, selector: "#" + String(a.id).replace(/([ #;?%&,.+*~\\':"!^$[\]()=>|/@])/g, "\\$1") });
  if (a.name) out.push({ priority: 3, type: "name", value: a.name, selector: '[name="' + String(a.name).replace(/"/g, '\\"') + '"]' });
  if (a.role && node.label) out.push({ priority: 4, type: "role-label", value: { role: a.role, label: node.label }, selector: null });
  if (node.label) out.push({ priority: 5, type: "label-fallback", value: node.label, selector: null });
  return out;
}
function isControl(node) {
  const a = node.attributes || {};
  const tag = String(node.tag || "").toLowerCase();
  const role = String(a.role || "").toLowerCase();
  return /^(button|a|input|select|textarea|label|summary|option)$/.test(tag) ||
    /^(button|link|menuitem|tab|checkbox|radio|switch|option|treeitem|combobox)$/.test(role) ||
    Boolean(a["data-testid"] || a["data-action"] || a.onclick || a["aria-haspopup"] || a["aria-expanded"] || a["aria-controls"] || a.tabindex);
}
function requestDescriptor(record) {
  const d = record.data || {};
  const req = d.request || {};
  const url = req.url || d.url || {};
  return {
    origin: url.origin || null,
    path: url.path || null,
    queryKeys: unique(url.queryKeys || []),
    queryParamTypes: url.queryParamTypes || {},
    method: String(d.method || req.method || "").toUpperCase() || null,
    transport: d.transport || d.source || null,
    requestBody: req.body || d.requestBody || null,
    response: d.response || null,
    phase: d.phase || null,
    requestId: d.requestId || null,
    status: d.statusCode || d.response?.status || null,
    resourceType: d.resourceType || null
  };
}
function pushVariant(list, value) {
  const json = JSON.stringify(value);
  if (!list.some(x => JSON.stringify(x) === json)) list.push(value);
}
function mdEscape(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

(async () => {
  const rawText = await fs.readFile(input, "utf8");
  const inventory = JSON.parse(rawText);
  if (!inventory || !Array.isArray(inventory.records) || !Array.isArray(inventory.assets)) {
    throw new Error("Input is not an AVIS Raw Capture inventory: records[] and assets[] are required.");
  }

  const records = [...inventory.records].sort((a, b) =>
    String(a.time || "").localeCompare(String(b.time || "")) || Number(a.id || 0) - Number(b.id || 0)
  );
  const pages = new Map();
  const routes = new Map();
  const controls = new Map();
  const interactions = [];
  const endpoints = new Map();
  const contracts = new Map();
  const recordKinds = {};
  const transports = {};
  const taskTypes = new Set();
  const taskStatuses = new Set();
  const taskRows = new Map();
  const routeVisits = [];
  const navigationLinks = [];
  const navigationLinkKeys = new Set();
  const unknownNotes = [];

  for (let i = 0; i < records.length; i++) {
    const wrapper = records[i] || {};
    const d = wrapper.data || {};
    const kind = d.kind || "unknown";
    recordKinds[kind] = (recordKinds[kind] || 0) + 1;
    const evidenceId = String(wrapper.id ?? ("index-" + i));
    const baseEvidence = {
      recordId: evidenceId,
      time: wrapper.time || d.time || d.timestamp || null,
      tabId: wrapper.tabId ?? d.tabId ?? null,
      frameId: wrapper.frameId ?? d.frameId ?? null,
      page: wrapper.page || null,
      ingestSource: wrapper.ingestSource || null
    };

    if (kind === "dom-snapshot") {
      const route = cleanRoute(d.page || {});
      const key = routeKey(route);
      const snapshot = {
        ...baseEvidence,
        reason: d.reason || null,
        title: d.page?.title || null,
        readyState: d.page?.readyState || null,
        dom: {
          total: d.dom?.total ?? null,
          captured: d.dom?.captured ?? (d.dom?.nodes || []).length,
          truncated: Boolean(d.dom?.truncated)
        },
        route
      };
      if (!pages.has(key)) pages.set(key, { route, snapshots: [], titles: [], evidence: [] });
      const page = pages.get(key);
      page.snapshots.push(snapshot);
      if (d.page?.title) page.titles.push(d.page.title);
      page.evidence.push(evidenceId);
      routeVisits.push({ ...baseEvidence, route, reason: d.reason || null });

      const nodes = Array.isArray(d.dom?.nodes) ? d.dom.nodes : [];
      for (const node of nodes) {
        const attrs = node.attributes || {};
        const rawRowKey = attrs["data-row-key"];
        if (typeof rawRowKey === "string") {
          const parts = rawRowKey.split("#");
          const taskType = parts[0] || "";
          const taskStatus = parts.length > 1 ? parts[parts.length - 1] : "";
          if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(taskType) && taskStatus) {
            taskTypes.add(taskType);
            taskStatuses.add(taskStatus);
            const taskRowKey = [routeKey(route), taskType, taskStatus].join("|");
            if (!taskRows.has(taskRowKey)) {
              taskRows.set(taskRowKey, {
                route,
                taskType,
                taskStatus,
                selectorCandidate: '[data-row-key^="' + taskType + '#"]',
                keySegmentCount: parts.length,
                snapshotObservations: 0,
                evidence: [],
                frameIds: []
              });
            }
            const taskRow = taskRows.get(taskRowKey);
            taskRow.snapshotObservations++;
            taskRow.evidence.push(evidenceId);
            if (baseEvidence.frameId !== null) taskRow.frameIds.push(baseEvidence.frameId);
          }
        }
        if (!isControl(node)) continue;
        const parent = Number.isInteger(node.parentIndex) && node.parentIndex >= 0 ? nodes[node.parentIndex] : null;
        if (String(node.tag || "").toLowerCase() === "a" && attrs.href && typeof attrs.href === "object" && attrs.href.origin && attrs.href.path) {
          const link = {
            fromRoute: route,
            label: node.label || null,
            target: { origin: attrs.href.origin, path: attrs.href.path, queryKeys: unique(attrs.href.queryKeys || []) },
            evidenceId,
            frameId: baseEvidence.frameId,
            selectorCandidates: selectorCandidates(node),
            status: "observed-anchor-href"
          };
          const linkKey = JSON.stringify([routeKey(route), link.target.origin, link.target.path, link.target.queryKeys, link.label]);
          if (!navigationLinkKeys.has(linkKey)) {
            navigationLinkKeys.add(linkKey);
            navigationLinks.push(link);
          }
        }
        const keyParts = [
          route.origin, route.path, route.hashRoute || "",
          String(node.tag || ""), attrs["data-testid"] || "", attrs.id || "",
          attrs.name || "", attrs.role || "", node.label || ""
        ];
        const ckey = keyParts.join("|");
        if (!controls.has(ckey)) {
          controls.set(ckey, {
            tag: node.tag || null,
            label: node.label || null,
            role: attrs.role || null,
            attributes: attrs,
            parent: parent ? { tag: parent.tag || null, label: parent.label || null, attributes: parent.attributes || {} } : null,
            route,
            visibleInSnapshots: 0,
            evidence: [],
            selectorCandidates: selectorCandidates(node),
            status: "observed-control-candidate"
          });
        }
        const item = controls.get(ckey);
        item.visibleInSnapshots += node.visible ? 1 : 0;
        item.evidence.push(evidenceId);
      }
      for (const frame of d.frames || []) {
        if (frame.sameOrigin === false) unknownNotes.push("Cross-origin iframe observed but its DOM is not proven captured: " + evidenceId);
      }
    }

    if (kind === "route-change") {
      const route = cleanRoute({
        origin: wrapper.page ? String(wrapper.page).split("/").slice(0, 3).join("/") : null,
        path: d.path || "/",
        hashRoute: d.hashRoute,
        queryKeys: d.queryKeys,
        queryParamTypes: d.queryParamTypes,
        hashQueryKeys: d.hashQueryKeys,
        hashQueryParamTypes: d.hashQueryParamTypes
      });
      const key = routeKey(route);
      if (!routes.has(key)) routes.set(key, { route, evidence: [], firstSeen: baseEvidence.time, lastSeen: baseEvidence.time });
      const item = routes.get(key);
      item.evidence.push(evidenceId);
      item.lastSeen = baseEvidence.time || item.lastSeen;
    }

    if (kind === "user-interaction") {
      interactions.push({
        ...baseEvidence,
        event: d.event || "unknown",
        target: d.target || null,
        form: d.form || null,
        control: d.control || null,
        key: d.key || null,
        valuesCaptured: false,
        correlation: { status: "not-correlated-yet", laterSnapshots: [], laterNetworkRecords: [] }
      });
    }

    if (kind === "network" || kind === "browser-network-event") {
      const req = requestDescriptor(wrapper);
      const transport = req.transport || "unknown";
      transports[transport] = (transports[transport] || 0) + 1;
      if (req.origin && req.path && req.method) {
        const key = [req.origin, req.method, req.path].join(" ");
        if (!endpoints.has(key)) {
          endpoints.set(key, {
            origin: req.origin,
            method: req.method,
            pathTemplate: req.path,
            queryKeys: [],
            queryParamTypes: {},
            transports: [],
            statuses: [],
            requestSchemas: [],
            responseSchemas: [],
            phases: [],
            requestIds: [],
            evidence: [],
            methodRisk: /^(POST|PUT|PATCH|DELETE)$/.test(req.method) ? "potentially-state-changing" : /^(GET|HEAD|OPTIONS)$/.test(req.method) ? "read-method-by-convention-not-verified" : "unknown"
          });
          contracts.set(key, { endpointKey: key, requestVariants: [], responseVariants: [], caveats: [] });
        }
        const endpoint = endpoints.get(key);
        const contract = contracts.get(key);
        endpoint.queryKeys = unique(endpoint.queryKeys.concat(req.queryKeys));
        endpoint.transports = unique(endpoint.transports.concat(transport));
        if (req.status !== null) endpoint.statuses = unique(endpoint.statuses.concat(String(req.status)));
        if (req.phase) endpoint.phases = unique(endpoint.phases.concat(req.phase));
        if (req.requestId) endpoint.requestIds = unique(endpoint.requestIds.concat(req.requestId));
        endpoint.evidence.push(evidenceId);
        for (const [name, types] of Object.entries(req.queryParamTypes || {})) {
          endpoint.queryParamTypes[name] = unique((endpoint.queryParamTypes[name] || []).concat(types || []));
        }
        if (req.requestBody) {
          pushVariant(endpoint.requestSchemas, req.requestBody);
          pushVariant(contract.requestVariants, { descriptor: req.requestBody, evidenceId });
        }
        const responseSchema = req.response?.jsonSchema || null;
        if (responseSchema) {
          pushVariant(endpoint.responseSchemas, responseSchema);
          pushVariant(contract.responseVariants, {
            status: req.response?.status ?? req.status,
            mime: req.response?.mime || null,
            schema: responseSchema,
            evidenceId
          });
        }
        if (req.transport === "websocket" || req.transport === "eventsource") {
          contract.caveats.push("Connection metadata only; message payloads are not captured.");
        }
      } else {
        unknownNotes.push("Network record has incomplete endpoint/method descriptor: " + evidenceId);
      }
    }
  }

  // Best-effort temporal correlation. This does not claim a shared request ID.
  // Binary-search each sorted stream, then cap returned evidence to avoid quadratic work
  // on large captures (up to 100,000 stored records).
  const timeline = records.map((r, i) => ({
    r, i, time: Date.parse(r.time || r.data?.time || r.data?.timestamp || "")
  })).filter(x => Number.isFinite(x.time)).sort((a, b) => a.time - b.time || a.i - b.i);
  const snapshotsByTime = timeline.filter(x => x.r.data?.kind === "dom-snapshot");
  const networkByTime = timeline.filter(x => x.r.data?.kind === "network" || x.r.data?.kind === "browser-network-event");
  function firstAtOrAfter(list, t) {
    let low = 0, high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (list[mid].time < t) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  function collectWindow(list, t, cap) {
    const out = [];
    let index = firstAtOrAfter(list, t);
    for (; index < list.length && list[index].time <= t + 5000 && out.length < cap; index++) {
      const entry = list[index];
      out.push(String(entry.r.id ?? ("index-" + entry.i)));
    }
    return { ids: out, truncated: index < list.length && list[index].time <= t + 5000 };
  }
  for (const interaction of interactions) {
    const t = Date.parse(interaction.time || "");
    if (!Number.isFinite(t)) continue;
    const snapshots = collectWindow(snapshotsByTime, t, 5);
    const network = collectWindow(networkByTime, t, 40);
    interaction.correlation.laterSnapshots = snapshots.ids;
    interaction.correlation.laterNetworkRecords = network.ids;
    interaction.correlation.truncated = snapshots.truncated || network.truncated;
    if (snapshots.ids.length || network.ids.length) {
      interaction.correlation.status = "best-effort-time-window-5s";
    }
  }

  const siteMap = {
    format: "AVIS_AGENT_SITE_MAP_V1",
    sourceFormat: inventory.format || null,
    session: inventory.session || null,
    routes: [
      ...[...pages.values()].map(p => ({
        route: p.route,
        snapshotCount: p.snapshots.length,
        titles: unique(p.titles),
        evidence: unique(p.evidence)
      })),
      ...[...routes.values()].filter(r => !pages.has(routeKey(r.route)))
    ].sort((a, b) => routeKey(a.route).localeCompare(routeKey(b.route))),
    navigationLinks
  };
  const pagesOut = {
    format: "AVIS_AGENT_PAGES_V1",
    pages: [...pages.values()].map(p => ({
      route: p.route,
      titles: unique(p.titles),
      snapshots: p.snapshots,
      notes: p.snapshots.some(s => s.dom.truncated) ? ["At least one DOM snapshot was truncated."] : []
    }))
  };
  const controlsOut = {
    format: "AVIS_AGENT_CONTROLS_V1",
    note: "Selector candidates are unverified. Validate uniqueness and state on the portal before automating.",
    controls: [...controls.values()].map(c => ({ ...c, evidence: unique(c.evidence) }))
  };
  const interactionsOut = {
    format: "AVIS_AGENT_INTERACTIONS_V1",
    note: "Time-window correlations are inferred, not a direct Fetch/webRequest request ID join.",
    interactions
  };
  const endpointsOut = {
    format: "AVIS_AGENT_ENDPOINTS_V1",
    note: "HTTP method classes are conventions only: POST/PUT/PATCH/DELETE may change state; GET/HEAD/OPTIONS are normally read methods but still require runtime verification.",
    endpoints: [...endpoints.values()].map(e => ({ ...e, evidence: unique(e.evidence) }))
  };
  const contractsOut = {
    format: "AVIS_AGENT_API_CONTRACTS_V1",
    contracts: [...contracts.values()]
  };
  const assetsOut = {
    format: "AVIS_AGENT_ASSETS_V1",
    assets: (inventory.assets || []).map(a => ({
      url: a.url || null,
      filePath: a.filePath || null,
      mime: a.mime || null,
      bytes: a.bytes || 0,
      time: a.time || null
    }))
  };
  const taskRowsOut = {
    format: "AVIS_AGENT_TASK_ROWS_V1",
    note: "Task types/statuses are extracted from row-key metadata, including rows that are not interactive controls. Observation counts may include the same virtualized row in multiple snapshots.",
    rows: [...taskRows.values()].map(row => ({
      ...row,
      evidence: unique(row.evidence),
      frameIds: unique(row.frameIds)
    }))
  };
  const coverageOut = {
    format: "AVIS_AGENT_COVERAGE_V1",
    session: inventory.session || null,
    records: records.length,
    recordKinds,
    pageRoutes: pages.size,
    routeChangeEvents: routes.size,
    controls: controls.size,
    interactions: interactions.length,
    endpoints: endpoints.size,
    transports,
    assets: assetsOut.assets.length,
    taskRowGroups: taskRows.size,
    observedTaskTypes: [...taskTypes].sort(),
    observedTaskStatuses: [...taskStatuses].sort(),
    coverageStatement: "This report describes only what the captured account/session actually exposed. Missing items remain unknown."
  };

  const unknowns = [
    "# Unknowns and coverage gaps",
    "",
    "This file is generated from one browser inventory. It does not infer that unobserved features are absent.",
    "",
    "- Unvisited routes and menus remain unknown.",
    "- Permission-gated pages and actions from other roles remain unknown.",
    "- Uncalled API endpoints and unobserved request variants remain unknown.",
    "- Backend source code and server-side route definitions are not present in a browser capture.",
    "- API values, cookies, authorization values and document bodies are intentionally omitted by the capture policy.",
    "- Closed Shadow DOM, inaccessible cross-origin iframe DOM and worker-internal traffic may be absent.",
    "- Control selector candidates have not been validated for uniqueness.",
    "- Interaction-to-network matches use a 5-second time window and are only inferred.",
    ...unique(unknownNotes).map(x => "- " + x),
    "",
    "## Observed coverage",
    "",
    "- Routes/snapshotted pages: " + pages.size,
    "- Control candidates: " + controls.size,
    "- Interactions: " + interactions.length,
    "- Endpoint templates: " + endpoints.size,
    "- Static assets: " + assetsOut.assets.length,
    "",
    "## Next capture pass",
    "",
    "Visit each remaining authorized route; open each menu/modal/tab; exercise safe filters, sorting and pagination; inspect read-only details; scroll lazy-loaded content; record every visible task type/status; add the exact API/CDN origins required; export JSON and ZIP; verify sensitive labels before sharing."
  ].join("\n");

  const outputs = {
    "site-map.json": siteMap,
    "pages.json": pagesOut,
    "controls.json": controlsOut,
    "interactions.json": interactionsOut,
    "api-endpoints.json": endpointsOut,
    "api-contracts.json": contractsOut,
    "assets-index.json": assetsOut,
    "task-rows.json": taskRowsOut,
    "coverage.json": coverageOut
  };
  await fs.mkdir(outputDir, { recursive: true });
  for (const [name, value] of Object.entries(outputs)) {
    await fs.writeFile(path.join(outputDir, name), JSON.stringify(value, null, 2) + "\n", "utf8");
  }
  await fs.writeFile(path.join(outputDir, "unknowns.md"), unknowns + "\n", "utf8");

  console.log("Inventory analyzed.");
  console.log("Output: " + path.resolve(outputDir));
  console.log(JSON.stringify({
    records: records.length,
    routes: pages.size,
    controls: controls.size,
    interactions: interactions.length,
    endpoints: endpoints.size,
    assets: assetsOut.assets.length,
    taskRowGroups: taskRows.size,
    observedTaskTypes: [...taskTypes].sort(),
    observedTaskStatuses: [...taskStatuses].sort()
  }, null, 2));
})().catch(error => {
  console.error("Analysis failed: " + (error?.stack || error));
  process.exitCode = 1;
});
