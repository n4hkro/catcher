import { identifier } from "../core/identifier";
import { isTabbable } from "tabbable";
import { browserState, metrics } from "./runtime";
import {
  computeAccessibleName,
  computeAccessibleDescription,
  getRole,
} from "dom-accessibility-api";
import { brief, endpoint } from "../core/urls";
import {
  LIMITS,
  type Evidence,
  type InventoryNode,
  type Props,
  type SurfaceArea,
} from "../core/protocol";

export function observeDocument(emit: (e: Evidence) => void) {
  const ids = new WeakMap<Node, number>(),
    hosts = new WeakMap<Node, Element>(),
    roots = new Map<Node, MutationObserver>();
  let next = 1,
    stopped = false;
  const stopMetrics = metrics(emit);
  void browserState((e) => {
    if (!stopped) emit(e);
  });
  const id = (el: Node) => {
    let n = ids.get(el);
    if (!n) {
      n = next++;
      ids.set(el, n);
    }
    return n;
  };
  const abort = new AbortController();
  function describe(el: Element): InventoryNode {
    const root = el.getRootNode(),
      parent =
        el.parentElement ??
        hosts.get(root) ??
        (root instanceof ShadowRoot ? root.host : null);
    const tag = el.localName.slice(0, 80),
      attributes: Props = {},
      state: Props = {};
    for (const k of [
      "id", "class", "name", "type", "role", "data-testid", "tabindex",
      "hidden", "open", "disabled", "checked", "selected", "required",
      "inert", "title", "alt", "lang", "rel", "href", "src", "style",
      "slot", "part", "scope", "headers", "rowspan", "colspan", "popover",
      "popovertarget", "aria-label", "aria-labelledby", "aria-describedby",
      "aria-description", "aria-expanded", "aria-selected", "aria-checked",
      "aria-controls", "aria-current", "aria-haspopup", "aria-pressed",
      "aria-disabled", "aria-invalid", "aria-live", "aria-level",
      "aria-rowindex", "aria-colindex", "aria-rowcount", "aria-colcount",
      "aria-rowspan", "aria-colspan",
    ]) {
      if (el.hasAttribute(k) && Object.keys(attributes).length < 40)
        attributes[k] = brief(el.getAttribute(k), 220);
    }
    const candidateRole = getRole(el);
    const role = typeof candidateRole === "string" ? candidateRole.slice(0, 80) : null;
    const editable = el.closest(
      'textarea,[contenteditable]:not([contenteditable="false"])',
    );
    let name = brief(
      el.getAttribute("aria-label") ??
        el.getAttribute("alt") ??
        el.getAttribute("title"),
    );
    if (
      !editable &&
      role &&
      [
        "button",
        "link",
        "menuitem",
        "tab",
        "heading",
        "option",
        "treeitem",
      ].includes(role) &&
      !el.querySelector("input,textarea,[contenteditable]")
    ) {
      name = brief(computeAccessibleName(el));
    }
    if (!name && el.matches("input,textarea,select") && "labels" in el) {
      const label = (el as HTMLInputElement).labels?.[0];
      if (label && !label.querySelector("textarea,[contenteditable]"))
        name = brief(label.textContent);
    }
    if (el instanceof HTMLInputElement && el.type === "file") {
      state.files = el.files?.length ?? 0;
      state.multiple = el.multiple;
    }
    if (el instanceof HTMLAnchorElement)
      state.download = el.hasAttribute("download");
    if (el instanceof HTMLDetailsElement || el instanceof HTMLDialogElement)
      state.open = el.open;
    if (
      el instanceof HTMLInputElement &&
      ["checkbox", "radio"].includes(el.type)
    ) {
      state.checked = el.checked;
      state.indeterminate = el.indeterminate;
    }
    if (el.matches("button,a,input,select,textarea,[tabindex]"))
      state.tabbable = isTabbable(el);
    if (el instanceof HTMLSelectElement) {
      state.selectedIndex = el.selectedIndex;
      state.options = el.length;
    }
    if (el.matches("button,input,select,textarea")) {
      state.disabled = el.matches(":disabled");
      state.required = el.matches(":required");
    }
    state.hidden = el.hasAttribute("hidden");
    state.inert = el.closest("[inert]") !== null;
    if (el.hasAttribute("popover"))
      state.popoverOpen = el.matches(":popover-open");
    if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) {
      state.scrollTop = el.scrollTop;
      state.scrollLeft = el.scrollLeft;
    }
    const text =
      !editable && !el.matches("script,style,input,textarea,select,template")
        ? brief(
            Array.from(el.childNodes)
              .filter((n) => n.nodeType === Node.TEXT_NODE)
              .map((n) => n.textContent)
              .join(" "),
            360,
          )
        : "";
    const description =
      !editable &&
      role &&
      (el.hasAttribute("aria-describedby") ||
        el.hasAttribute("aria-description"))
        ? brief(computeAccessibleDescription(el), 360)
        : "";
    return {
      id: id(el),
      parent: parent ? id(parent) : null,
      zone:
        root instanceof ShadowRoot
          ? "shadow"
          : root instanceof DocumentFragment
            ? "template"
            : "document",
      tag,
      role,
      name: name || null,
      attributes,
      state,
      link: endpoint(
        el.getAttribute("href") ?? el.getAttribute("src"),
        el.baseURI,
      ),
      previous: el.previousElementSibling
        ? id(el.previousElementSibling)
        : null,
      text: text || null,
      description: description || null,
    };
  }
  function surface(el: Element) {
    const area: Record<string, SurfaceArea> = {
      iframe: "frame",
      script: "script",
      style: "stylesheet",
      link: "link",
      img: "image",
      audio: "media",
      video: "media",
      track: "track",
      form: "form",
      table: "table",
      template: "template",
      svg: "svg",
    };
    const type =
      (Object.hasOwn(area, el.localName) ? area[el.localName] : undefined) ??
      (el.matches(
        '[role="grid"],[role="treegrid"],[role="table"],[role="listbox"]',
      )
        ? "table"
        : undefined);
    if (!type) return;
    const meta: Props = {};
    let url = el.getAttribute("src") ?? el.getAttribute("href");
    if (el instanceof HTMLImageElement) {
      url = el.currentSrc || url;
      meta.width = el.naturalWidth;
      meta.height = el.naturalHeight;
      meta.loading = el.loading;
    }
    if (el instanceof HTMLFormElement) {
      meta.controls = el.elements.length;
      meta.method = el.method;
      url = el.action;
    }
    if (el instanceof HTMLTableElement) {
      meta.rows = el.rows.length;
      meta.headers = el.querySelectorAll("th").length;
    }
    if (type === "table") {
      meta.declaredRows = Number(el.getAttribute("aria-rowcount")) || null;
      meta.declaredColumns = Number(el.getAttribute("aria-colcount")) || null;
      const rows = Array.from(
        el.querySelectorAll('tr,[role="row"],[role="option"]'),
      ).slice(0, LIMITS.nodes);
      meta.observedRows = rows.length;
      meta.visibleRows = rows.filter((row) => {
        const r = row.getBoundingClientRect();
        return (
          r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight
        );
      }).length;
    }
    if (el instanceof HTMLScriptElement) {
      meta.type = brief(el.type) || "classic";
      meta.async = el.async;
      meta.defer = el.defer;
      meta.inline = !el.src;
      meta.inlineChars = el.src ? 0 : (el.textContent?.length ?? 0);
    }
    if (el instanceof HTMLLinkElement) {
      meta.rel = brief(el.rel);
      meta.media = brief(el.media);
    }
    if (el instanceof HTMLTrackElement) {
      meta.language = brief(el.srclang);
      meta.kind = brief(el.kind);
    }
    if (el instanceof HTMLMediaElement) {
      url = el.currentSrc || url;
      meta.tracks = el.textTracks.length;
      meta.paused = el.paused;
      meta.duration = Number.isFinite(el.duration) ? el.duration : null;
    }
    if (el instanceof HTMLIFrameElement)
      meta.sameOrigin =
        endpoint(el.src, el.baseURI)?.origin === location.origin;
    if (
      el instanceof HTMLScriptElement &&
      el.type === "application/ld+json" &&
      (el.textContent?.length ?? 0) < 128000
    ) {
      try {
        const x: unknown = JSON.parse(el.textContent || "");
        const data = Array.isArray(x) ? x : [x];
        for (const item of data.slice(0, 50))
          if (
            item &&
            typeof item === "object" &&
            typeof item["@type"] === "string"
          )
            emit({
              kind: "surface",
              area: "structured-data",
              node: id(el),
              url: null,
              meta: { type: brief(item["@type"]) },
            });
      } catch {
        /* invalid JSON-LD */
      }
    }

    emit({
      kind: "surface",
      area: type,
      node: id(el),
      url: endpoint(url, el.baseURI),
      meta,
    });
  }
  function observe(root: Node) {
    if (roots.has(root)) return;
    const observer = new MutationObserver(recordMutations);
    roots.set(root, observer);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
      attributeFilter: [
        "id", "class", "name", "type", "role", "data-testid", "tabindex",
        "hidden", "open", "disabled", "checked", "selected", "required",
        "inert", "title", "alt", "lang", "rel", "href", "src", "style",
        "slot", "part", "scope", "headers", "rowspan", "colspan", "popover",
        "popovertarget", "aria-label", "aria-labelledby", "aria-describedby",
        "aria-description", "aria-expanded", "aria-selected", "aria-checked",
        "aria-controls", "aria-current", "aria-haspopup", "aria-pressed",
        "aria-disabled", "aria-invalid", "aria-live", "aria-level",
        "aria-rowindex", "aria-colindex", "aria-rowcount", "aria-colcount",
        "aria-rowspan", "aria-colspan",
      ],
    });
  }
  function walk(
    start: Element,
    mode: "snapshot" | "add",
    group: string,
    limit: number,
    placement?: Pick<InventoryNode, "parent" | "previous" | "zone">,
  ) {
    let seen = 0;
    const stack = [{ node: start, siblings: false }];
    let nodes: InventoryNode[] = [];
    while (stack.length && seen < limit) {
      const { node: el, siblings } = stack.pop()!;
      if (siblings && el.nextElementSibling)
        stack.push({ node: el.nextElementSibling, siblings: true });
      seen++;
      const node = describe(el);
      if (placement) {
        if (el === start) {
          node.parent = placement.parent;
          node.previous = placement.previous;
        }
        // A synchronously detached subtree no longer has its original shadow/template root.
        if (el.getRootNode() === start) node.zone = placement.zone;
      }
      nodes.push(node);
      surface(el);
      if (nodes.length === LIMITS.chunk) {
        emit({ kind: "dom", mode, group, nodes, removed: [] });
        nodes = [];
      }
      const children = [
        el.shadowRoot,
        el instanceof HTMLTemplateElement ? el.content : null,
      ];
      for (const tree of children)
        if (tree) {
          hosts.set(tree, el);
          observe(tree);
          if (tree.firstElementChild)
            stack.push({ node: tree.firstElementChild, siblings: true });
        }
      if (el.firstElementChild)
        stack.push({ node: el.firstElementChild, siblings: true });
    }
    if (nodes.length) emit({ kind: "dom", mode, group, nodes, removed: [] });
    return { seen, complete: stack.length === 0 };
  }
  function recordMutations(changes: MutationRecord[]) {
    const group = identifier();
    let budget = 1500;
    for (const m of changes) {
      if (budget <= 0) {
        emit({ kind: "diagnostic", code: "mutation-budget", count: 1 });
        break;
      }
      if (m.type === "characterData" && m.target.parentElement) {
        const owner =
          m.target.parentElement.closest(
            "a,button,option,label,h1,h2,h3,h4,h5,h6,[role]",
          ) ?? m.target.parentElement;
        if (owner) {
          budget--;
          emit({
            kind: "dom",
            mode: "update",
            group,
            nodes: [describe(owner)],
            removed: [],
          });
        }
      }
      if (m.type === "attributes" && m.target instanceof Element) {
        budget--;
        emit({
          kind: "dom",
          mode: "update",
          group,
          nodes: [describe(m.target)],
          removed: [],
        });
      }
      if (m.type === "childList" && m.target instanceof Element) {
        budget--;
        emit({
          kind: "dom",
          mode: "update",
          group,
          nodes: [describe(m.target)],
          removed: [],
        });
      }
      for (const n of m.removedNodes) {
        if (budget <= 0) {
          emit({ kind: "diagnostic", code: "mutation-budget", count: 1 });
          return;
        }
        if (n instanceof Element) {
          budget--;
          emit({
            kind: "dom",
            mode: "remove",
            group,
            nodes: [],
            removed: [id(n)],
          });
        }
      }
      const root = m.target.getRootNode();
      const parent =
        m.target instanceof Element
          ? m.target
          : (hosts.get(m.target) ??
            (m.target instanceof ShadowRoot ? m.target.host : null));
      let preceding = m.previousSibling;
      while (preceding && !(preceding instanceof Element))
        preceding = preceding.previousSibling;
      let previous = preceding ? id(preceding) : null;
      for (const n of m.addedNodes) {
        if (budget <= 0) {
          emit({ kind: "diagnostic", code: "mutation-budget", count: 1 });
          return;
        }
        if (n instanceof Element) {
          const r = walk(n, "add", group, budget, {
            parent: parent ? id(parent) : null,
            previous,
            zone:
              root instanceof ShadowRoot
                ? "shadow"
                : root instanceof DocumentFragment
                  ? "template"
                  : "document",
          });
          previous = id(n);
          budget -= r.seen;
          if (!r.complete)
            emit({ kind: "diagnostic", code: "subtree-budget", count: 1 });
        }
      }
    }
  }
  // attachShadow on a connected host does not produce a light-DOM mutation.
  // Discover new open roots without patching the site's JavaScript prototypes.
  function discoverRoots() {
    if (stopped || !document.documentElement) return;
    const stack: Element[] = [document.documentElement];
    let seen = 0;
    while (stack.length && seen++ < LIMITS.nodes) {
      const el = stack.pop()!;
      for (const root of [
        el.shadowRoot,
        el instanceof HTMLTemplateElement ? el.content : null,
      ]) {
        if (!root) continue;
        if (!roots.has(root)) {
          hosts.set(root, el);
          observe(root);
          let budget = LIMITS.nodes;
          const group = identifier();
          for (const child of root.children) {
            if (budget <= 0) {
              emit({
                kind: "diagnostic",
                code: "shadow-discovery-budget",
                count: 1,
              });
              break;
            }
            const result = walk(child, "add", group, budget);
            budget -= result.seen;
            if (!result.complete)
              emit({
                kind: "diagnostic",
                code: "shadow-discovery-budget",
                count: 1,
              });
          }
        }
        for (const child of root.children) stack.push(child);
      }
      for (const child of el.children) stack.push(child);
    }
    for (const [root, observer] of roots) {
      const host = hosts.get(root);
      if (host && !host.isConnected) {
        recordMutations(observer.takeRecords());
        observer.disconnect();
        roots.delete(root);
      }
    }
  }
  const discovery = setInterval(discoverRoots, 1000);
  function snapshot() {
    if (stopped || !document.documentElement) return;
    const group = identifier(),
      // Inherited about: and blob: documents have an HTTP security origin.
      // The background verifies the browser-reported sender origin as well.
      page = endpoint(location.href) ?? endpoint(globalThis.origin + "/");
    if (!page) return;
    emit({
      kind: "page",
      reason: "snapshot",
      page,
      title: brief(document.title),
      language: brief(document.documentElement.lang, 80),
      meta: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    });
    const r = walk(document.documentElement, "snapshot", group, LIMITS.nodes);
    emit({ kind: "checkpoint", group, count: r.seen, complete: r.complete });
    if (!r.complete)
      emit({ kind: "diagnostic", code: "snapshot-budget", count: 1 });
    for (const sheet of [
      ...document.styleSheets,
      ...document.adoptedStyleSheets,
    ].slice(0, 200)) {
      let count: number | null = null;
      try {
        count = sheet.cssRules.length;
      } catch {
        /* cross-origin CSSOM */
      }
      emit({
        kind: "surface",
        area: "stylesheet",
        node: sheet.ownerNode ? id(sheet.ownerNode) : null,
        url: endpoint(sheet.href),
        meta: {
          rules: count,
          disabled: sheet.disabled,
          media: brief(sheet.media.mediaText),
          adopted: !sheet.ownerNode,
        },
      });
    }
    document.fonts?.forEach((f) =>
      emit({
        kind: "surface",
        area: "font",
        node: null,
        url: null,
        meta: {
          family: brief(f.family),
          status: f.status,
          weight: brief(f.weight),
        },
      }),
    );
    for (const a of document.getAnimations().slice(0, 200))
      emit({
        kind: "surface",
        area: "animation",
        node: null,
        url: null,
        meta: { state: a.playState, rate: a.playbackRate },
      });
  }
  const actions = {
    click: "click",
    change: "change",
    input: "input",
    focusin: "focus",
    focusout: "blur",
    submit: "submit",
    keydown: "key",
    toggle: "toggle",
  } as const;
  for (const [type, action] of Object.entries(actions))
    document.addEventListener(
      type,
      (e) => {
        const target = e
          .composedPath()
          .find((n): n is Element => n instanceof Element);
        if (!target) return;
        const key = e instanceof KeyboardEvent ? e.key : null;
        if (
          key &&
          ![
            "Tab",
            "Enter",
            "Escape",
            " ",
            "ArrowUp",
            "ArrowDown",
            "ArrowLeft",
            "ArrowRight",
          ].includes(key)
        )
          return;
        emit({
          kind: "interaction",
          action,
          target: describe(
            target.closest("button,a,input,select,textarea,[role]") ?? target,
          ),
          key,
        });
      },
      { capture: true, passive: true, signal: abort.signal },
    );
  let lastScroll = 0;
  document.addEventListener(
    "scroll",
    (e) => {
      if (performance.now() - lastScroll < 300) return;
      lastScroll = performance.now();
      const el =
        e.target instanceof Element ? e.target : document.documentElement;
      if (el)
        emit({
          kind: "interaction",
          action: "scroll",
          key: null,
          target: describe(el),
        });
    },
    { capture: true, passive: true, signal: abort.signal },
  );
  const observedTiming = new WeakSet<PerformanceEntry>();
  function recordTiming(entries: PerformanceEntry[]) {
    for (const item of entries) {
      if (observedTiming.has(item)) continue;
      observedTiming.add(item);
      const e = item as PerformanceResourceTiming,
        url = endpoint(e.name);
      if (url)
        emit({
          kind: "resource",
          url,
          initiator: brief(e.initiatorType, 60),
          start: e.startTime,
          duration: e.duration,
          transfer: e.transferSize,
          encoded: e.encodedBodySize,
          decoded: e.decodedBodySize,
          protocol: brief(e.nextHopProtocol, 40),
        });
    }
  }
  const timing = new PerformanceObserver((list) =>
    recordTiming(list.getEntries()),
  );
  timing.observe({ type: "resource", buffered: true });
  observe(document);
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", snapshot, {
      once: true,
      signal: abort.signal,
    });
  else snapshot();
  return {
    snapshot,
    stop() {
      stopped = true;
      stopMetrics();
      abort.abort();
      clearInterval(discovery);
      for (const observer of roots.values())
        recordMutations(observer.takeRecords());
      recordTiming(timing.takeRecords());
      recordTiming(performance.getEntriesByType("resource"));
      for (const observer of roots.values()) observer.disconnect();
      roots.clear();
      timing.disconnect();
    },
  };
}
