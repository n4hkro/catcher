import type { Protocol } from "devtools-protocol";
import { LIMITS, type ArtifactPurpose, type Session } from "../core/protocol";
import { allowedOrigin } from "../core/urls";
import { loss, saveAsset, writeBatch } from "../storage/database";
import { NetworkCapture, decodeBody, type CaptureIO } from "./network";
import { computedStyles, scopedSnapshot } from "./snapshot";
import { storageExpression } from "./page-state";
import { BrowserResources } from "./resources";
import { FrameArtifacts } from "./frame-artifacts";
import { DeclaredSourceMaps } from "./source-maps";

const marker = "catcher-debugger-session";
type Target = { url: string; initialized: boolean; type: "page" | "iframe" | "worker" };
type Context = { url: string; frame: string; internal: boolean };
export class DebuggerCapture {
  private targets = new Map<string, Target>();
  private contexts = new Map<string, Context>();
  private frameUrls = new Map<string, string>();
  private frameTargets = new Map<string, string>();
  private sheets = new Map<
    string,
    { target: string; header: Protocol.CSS.CSSStyleSheetHeader }
  >();
  private scripts = new Map<
    string,
    { target: string; event: Protocol.Debugger.ScriptParsedEvent }
  >();
  private tasks = new Set<Promise<void>>();
  private network: NetworkCapture;
  private resources: BrowserResources;
  private frameArtifacts: FrameArtifacts;
  private sourceMaps: DeclaredSourceMaps;
  private attached = false;
  private stopping = false;
  private snapshotTask?: Promise<void>;
  private io: CaptureIO;
  constructor(private session: Session) {
    this.io = {
      allows: (url) => allowedOrigin(this.session.origins, url),
      send: <T>(method: string, params?: object, target?: string) =>
        this.send<T>(method, params, target),
      save: (url, mime, bytes, purpose, requestId, label) =>
        this.save(url, mime, bytes, purpose, requestId, label),
      loss: (code, count) => loss(this.session.id, code, count),
      emit: async (event, document = "", at = Date.now()) => {
        await writeBatch(
          {
            session: this.session.id,
            producer: "debugger",
            sequence: 0,
            items: [{ at, event }],
          },
          { source: "debugger", frame: -1, document, page: null },
          false,
        );
      },
    };
    this.network = new NetworkCapture(this.io);
    this.resources = new BrowserResources(this.io);
    this.frameArtifacts = new FrameArtifacts(this.io);
    this.sourceMaps = new DeclaredSourceMaps(this.io);
  }
  private send<T>(
    method: string,
    params: object = {},
    target = "",
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("CDP command timeout: " + method)),
        10_000,
      );
      chrome.debugger
        .sendCommand(
          { tabId: this.session.tab, ...(target ? { sessionId: target } : {}) },
          method,
          params,
        )
        .then(
          (value) => {
            clearTimeout(timer);
            resolve(value as T);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
    });
  }
  private track(task: Promise<void>) {
    const guarded = task
      .catch(() => this.io.loss("cdp-observation-error"))
      .catch(() => {});
    this.tasks.add(guarded);
    void guarded.finally(() => this.tasks.delete(guarded));
  }
  private async save(
    url: string,
    mime: string,
    bytes: Uint8Array<ArrayBuffer>,
    purpose: ArtifactPurpose,
    requestId: string,
    label?: string,
  ) {
    if (url.length > 8192 || !this.io.allows(url)) return null;
    return saveAsset(
      this.session.id,
      url,
      mime,
      bytes,
      this.session.tab,
      "debugger",
      ["dom", "accessibility", "mhtml"].includes(purpose)
        ? LIMITS.pageArchive
        : purpose === "screenshot"
          ? LIMITS.screenshot
          : LIMITS.asset,
      {
        purpose,
        requestId: requestId.slice(0, 240),
        label: label?.slice(0, 240),
      },
    );
  }
  private async json(
    url: string,
    data: unknown,
    purpose: ArtifactPurpose,
    label: string,
  ) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    await this.save(url, "application/json", bytes, purpose, "", label);
  }
  async start() {
    const saved = (await chrome.storage.session.get(marker))[marker] as
      | { id?: string; tab?: number }
      | undefined;
    let recovered = false;
    if (saved?.id === this.session.id && saved.tab === this.session.tab) {
      try {
        await this.send("Runtime.enable");
        recovered = true;
      } catch {
        /* browser detached while worker was gone */
      }
    }
    if (!recovered)
      await chrome.debugger.attach({ tabId: this.session.tab }, "1.3");
    this.attached = true;
    await chrome.storage.session.set({
      [marker]: { id: this.session.id, tab: this.session.tab },
    });
    const tab = await chrome.tabs.get(this.session.tab);
    this.targets.set("", {
      url: tab.url ?? this.session.origin,
      initialized: false,
      type: "page",
    });
    await this.initialize("");
    if (recovered) await this.io.loss("cdp-worker-recovered");
    this.track(this.snapshot());
  }
  private async initialize(target: string) {
    const entry = this.targets.get(target);
    if (!entry || entry.initialized) return;
    entry.initialized = true;
    try {
      await this.send(
        "Network.enable",
        {
          maxTotalBufferSize: LIMITS.totalAssets,
          maxResourceBufferSize: LIMITS.asset,
          maxPostDataSize: LIMITS.asset,
        },
        target,
      );
      // Chromium 159's durable store returns an empty bufferedData for an
      // already-started response stream, silently losing its first bytes.
      // Disable it explicitly (also on recovery) and use the renderer buffer.
      await this.send("Network.configureDurableMessages", {}, target).catch(() => {});
      for (const method of [
        ...(entry.type === "worker" ? [] : ["Page.enable", "DOM.enable", "CSS.enable"]),
        "Runtime.enable",
        "Debugger.enable",
      ]) {
        try {
          await this.send(method, {}, target);
        } catch {
          await this.io.loss(
            "cdp-" + method.replace(".", "-") + "-unavailable",
          );
        }
      }
      await this.send(
        "Target.setAutoAttach",
        {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: true,
          filter: [{ type: "iframe" }, { type: "worker" }, { exclude: true }],
        },
        target,
      );
    } catch (error) {
      entry.initialized = false;
      throw error;
    } finally {
      // Every attached target must resume, including failed initialization.
      if (target) await this.send("Runtime.runIfWaitingForDebugger", {}, target).catch(() => {});
    }
  }
  update(session: Session) {
    this.session = session;
    for (const [target, entry] of this.targets)
      if (!entry.initialized && this.io.allows(entry.url))
        this.track(this.initialize(target));
  }
  handle(
    source: chrome.debugger.DebuggerSession,
    method: string,
    raw: unknown,
  ) {
    if (!this.attached || this.stopping || source.tabId !== this.session.tab)
      return;
    const target = source.sessionId ?? "";
    if (method === "Target.attachedToTarget") {
      const p = raw as Protocol.Target.AttachedToTargetEvent;
      if (this.targets.size >= 128) {
        this.track(this.io.loss("cdp-frame-limit"));
        this.track(this.send<void>("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {}));
        return;
      }
      const type = p.targetInfo.type === "worker" ? "worker" : "iframe";
      let targetUrl = p.targetInfo.url;
      if (type === "worker" && targetUrl.startsWith("blob:")) {
        try { targetUrl = new URL(targetUrl).origin; } catch { /* opaque worker */ }
      }
      this.targets.set(p.sessionId, {
        url: targetUrl,
        initialized: false,
        type,
      });
      if (this.io.allows(targetUrl))
        this.track(this.initialize(p.sessionId));
      else {
        this.track(this.io.loss("cdp-frame-origin-unavailable"));
        this.track(this.send<void>("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {}));
      }
      return;
    }
    if (method === "Target.detachedFromTarget") {
      const id = (raw as Protocol.Target.DetachedFromTargetEvent).sessionId;
      this.network.detach(id);
      this.targets.delete(id);
      for (const [key, value] of this.sheets)
        if (value.target === id) this.sheets.delete(key);
      for (const [key, value] of this.scripts)
        if (value.target === id) this.scripts.delete(key);
      for (const key of this.contexts.keys())
        if (key.startsWith(id + "\0")) this.contexts.delete(key);
      for (const [frame, owner] of this.frameTargets)
        if (owner === id) { this.frameTargets.delete(frame); this.frameUrls.delete(frame); }
      return;
    }
    if (!this.targets.get(target)?.initialized) return;
    this.network.handle(method, raw, target);
    if (method === "Page.frameDetached") {
      const id = (raw as Protocol.Page.FrameDetachedEvent).frameId;
      this.frameUrls.delete(id);
      this.frameTargets.delete(id);
    }
    if (method === "Page.frameNavigated") {
      const frame = (raw as Protocol.Page.FrameNavigatedEvent).frame;
      this.frameUrls.set(frame.id, frame.url);
      this.frameTargets.set(frame.id, target);
      // Stylesheet IDs are renderer-specific and become invalid after document navigation.
      for (const [key, sheet] of this.sheets)
        if (sheet.header.frameId === frame.id) this.sheets.delete(key);
      if (!frame.parentId) this.targets.get(target)!.url = frame.url;
    }
    if (method === "Runtime.executionContextCreated") {
      const c = (raw as Protocol.Runtime.ExecutionContextCreatedEvent).context;
      const aux = c.auxData as { frameId?: string } | undefined;
      this.contexts.set(target + "\0" + c.id, {
        url: c.origin,
        frame: aux?.frameId ?? "",
        internal: c.name === "catcher-storage",
      });
    }
    if (method === "Runtime.executionContextDestroyed")
      this.contexts.delete(
        target +
          "\0" +
          (raw as Protocol.Runtime.ExecutionContextDestroyedEvent)
            .executionContextId,
      );
    if (method === "Runtime.executionContextsCleared") {
      for (const key of this.contexts.keys())
        if (key.startsWith(target + "\0")) this.contexts.delete(key);
      for (const [key, value] of this.scripts)
        if (value.target === target) this.scripts.delete(key);
    }
    if (method === "CSS.styleSheetAdded") {
      const header = (raw as Protocol.CSS.StyleSheetAddedEvent).header;
      if (this.sheets.size < LIMITS.files)
        this.sheets.set(target + "\0" + header.styleSheetId, {
          target,
          header,
        });
      else this.track(this.io.loss("cdp-stylesheet-limit"));
    }
    if (method === "CSS.styleSheetRemoved")
      this.sheets.delete(
        target +
          "\0" +
          (raw as Protocol.CSS.StyleSheetRemovedEvent).styleSheetId,
      );
    if (method === "Debugger.scriptParsed") {
      const event = raw as Protocol.Debugger.ScriptParsedEvent;
      if (this.scripts.size < LIMITS.files)
        this.scripts.set(target + "\0" + event.scriptId, { target, event });
      else this.track(this.io.loss("cdp-script-limit"));
    }
    if (
      method === "Runtime.consoleAPICalled" ||
      method === "Runtime.exceptionThrown"
    ) {
      const p = raw as Protocol.Runtime.ConsoleAPICalledEvent &
        Protocol.Runtime.ExceptionThrownEvent;
      const contextId =
        p.executionContextId ?? p.exceptionDetails?.executionContextId;
      const context = this.contexts.get(target + "\0" + contextId);
      const url = context?.url;
      if (url && !context?.internal && this.io.allows(url) && this.tasks.size < LIMITS.captureTasks)
        this.track(this.json(url, { method, event: raw }, "console", method));
    }
  }
  async detached(tab: number, reason: string) {
    if (tab !== this.session.tab || !this.attached || this.stopping) return;
    this.attached = false;
    await this.io.loss("cdp-detached-" + reason.slice(0, 40));
    await this.network.stop();
    await chrome.storage.session.remove(marker);
  }
  snapshot(): Promise<void> {
    if (this.snapshotTask) return this.snapshotTask;
    this.snapshotTask = this.takeSnapshot().finally(() => {
      this.snapshotTask = undefined;
    });
    return this.snapshotTask;
  }
  async checkpoint() {
    if (this.snapshotTask) await this.snapshotTask;
    await this.snapshot();
  }
  private async attempt(code: string, action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      await this.io.emit({
        kind: "diagnostic",
        code,
        count: 1,
        detail: String(error).slice(0, 360),
      });
    }
  }
  private async takeSnapshot() {
    if (!this.attached) return;
    for (const [target, entry] of this.targets) {
      if (!entry.initialized || entry.type === "worker") continue;
      let allFramesAllowed = true;
      await this.attempt("cdp-frame-tree-unavailable", async () => {
        const result = await this.send<Protocol.Page.GetFrameTreeResponse>(
          "Page.getFrameTree",
          {},
          target,
        );
        const walk = (tree: Protocol.Page.FrameTree) => {
          this.frameUrls.set(tree.frame.id, tree.frame.url);
          this.frameTargets.set(tree.frame.id, target);
          if (!this.io.allows(tree.frame.url)) allFramesAllowed = false;
          for (const child of tree.childFrames ?? []) walk(child);
        };
        entry.url = result.frameTree.frame.url;
        walk(result.frameTree);
      });
      if (!this.io.allows(entry.url)) continue;
      if (!target) {
        if (allFramesAllowed)
          await this.attempt("cdp-mhtml-unavailable", async () => {
            const { data } =
              await this.send<Protocol.Page.CaptureSnapshotResponse>(
                "Page.captureSnapshot",
                { format: "mhtml" },
              );
            await this.save(
              entry.url,
              "multipart/related",
              new TextEncoder().encode(data),
              "mhtml",
              "",
              "Rendered page archive",
            );
          });
        else await this.io.loss("mhtml-frame-origin-unavailable");
        await this.attempt("cdp-screenshot-unavailable", async () => {
          const metrics =
            await this.send<Protocol.Page.GetLayoutMetricsResponse>(
              "Page.getLayoutMetrics",
            );
          const { width, height } = metrics.cssContentSize;
          if (width * height > 32_000_000 || width <= 0 || height <= 0) {
            await this.io.loss("cdp-screenshot-pixel-limit");
            return;
          }
          const result =
            await this.send<Protocol.Page.CaptureScreenshotResponse>(
              "Page.captureScreenshot",
              {
                format: "png",
                captureBeyondViewport: true,
                fromSurface: true,
                clip: { x: 0, y: 0, width, height, scale: 1 },
              },
            );
          const bytes = decodeBody(result.data, true, LIMITS.screenshot);
          if (bytes)
            await this.save(
              entry.url,
              "image/png",
              bytes,
              "screenshot",
              "",
              "Full page screenshot",
            );
          else await this.io.loss("cdp-screenshot-size");
        });
      }
      await this.attempt("cdp-dom-snapshot-unavailable", async () => {
        const snapshot =
          await this.send<Protocol.DOMSnapshot.CaptureSnapshotResponse>(
            "DOMSnapshot.captureSnapshot",
            { computedStyles, includePaintOrder: true, includeDOMRects: true },
            target,
          );
        const scoped = scopedSnapshot(snapshot, (url) => this.io.allows(url));
        if (scoped.documents.length !== snapshot.documents.length)
          await this.io.loss(
            "cdp-snapshot-frame-excluded",
            snapshot.documents.length - scoped.documents.length,
          );
        await this.json(
          entry.url,
          { ...scoped, computedStyles },
          "dom",
          "DOM, text, shadow trees, layout and computed styles",
        );
      });
      await this.attempt("renderer-resource-tree-unavailable", () => this.resources.renderer(target));
    }
    // Limit concurrency so large styles/source bundles cannot flood the worker.
    const jobs: Array<() => Promise<void>> = [];
    for (const [frameId, url] of this.frameUrls) {
      if (!this.io.allows(url)) continue;
      const target = this.frameTargets.get(frameId) ?? "";
      jobs.push(() =>
        this.attempt("cdp-accessibility-unavailable", async () => {
          const tree =
            await this.send<Protocol.Accessibility.GetFullAXTreeResponse>(
              "Accessibility.getFullAXTree",
              { frameId },
              target,
            );
          await this.json(
            url,
            { frameId, ...tree },
            "accessibility",
            "Browser accessibility tree",
          );
        }),
      );
      jobs.push(() =>
        this.attempt("cdp-storage-unavailable", async () => {
          const world =
            await this.send<Protocol.Page.CreateIsolatedWorldResponse>(
              "Page.createIsolatedWorld",
              {
                frameId,
                worldName: "catcher-storage",
                grantUniveralAccess: false,
              },
              target,
            );
          await this.attempt("cdp-opfs-unavailable", () =>
            this.frameArtifacts.fileSystem(world.executionContextId, target));
          await this.attempt("cdp-generated-unavailable", () =>
            this.frameArtifacts.generated(world.executionContextId, target));
          const response = await this.send<Protocol.Runtime.EvaluateResponse>(
            "Runtime.evaluate",
            {
              expression: storageExpression,
              contextId: world.executionContextId,
              returnByValue: true,
              awaitPromise: true,
            },
            target,
          );
          if (response.exceptionDetails || !response.result.value)
            throw Error(
              response.exceptionDetails?.text ?? "Storage snapshot unavailable",
            );
          const value = response.result.value as {
            url: string;
            errors: string[];
            truncated: number;
            complete: boolean;
          };
          if (!this.io.allows(value.url)) throw Error("Storage frame navigated outside session origins");
          if (value.errors.length)
            await this.io.loss("storage-partial", value.errors.length);
          if (value.truncated)
            await this.io.loss("storage-budget", value.truncated);
          await this.json(
            value.url,
            response.result.value,
            "storage",
            "Web storage values, IndexedDB schemas and records",
          );
        }),
      );
    }
    for (const { target, header } of this.sheets.values()) {
      const url = header.sourceURL || this.frameUrls.get(header.frameId) || "";
      if (!this.io.allows(url)) continue;
      if (header.sourceMapURL) jobs.push(() => this.sourceMaps.capture(header.sourceMapURL!, url));
      jobs.push(() =>
        this.attempt("cdp-stylesheet-unavailable", async () => {
          const { text } =
            await this.send<Protocol.CSS.GetStyleSheetTextResponse>(
              "CSS.getStyleSheetText",
              { styleSheetId: header.styleSheetId },
              target,
            );
          await this.save(
            url,
            "text/css",
            new TextEncoder().encode(text),
            "stylesheet",
            header.styleSheetId,
            header.isConstructed
              ? "Constructed stylesheet"
              : "CSSOM stylesheet",
          );
        }),
      );
    }
    for (const { target, event } of this.scripts.values()) {
      const context = this.contexts.get(
        target + "\0" + event.executionContextId,
      );
      const url = !event.url || /^(?:blob:|wasm:)/.test(event.url)
        ? context?.url || this.targets.get(target)?.url || ""
        : event.url;
      if (
        !this.io.allows(url) ||
        context?.internal
      )
        continue;
      if (event.sourceMapURL) jobs.push(() => this.sourceMaps.capture(event.sourceMapURL!, url));
      jobs.push(() =>
        this.attempt("cdp-script-source-unavailable", async () => {
          const { scriptSource, bytecode } =
            await this.send<Protocol.Debugger.GetScriptSourceResponse>(
              "Debugger.getScriptSource",
              { scriptId: event.scriptId },
              target,
            );
          const wasm = event.scriptLanguage === "WebAssembly";
          const bytes = wasm ? decodeBody(bytecode ?? "", true, LIMITS.asset) : new TextEncoder().encode(scriptSource);
          if (!bytes || (wasm && !bytecode)) { await this.io.loss("cdp-wasm-unavailable"); return; }
          await this.save(
            url,
            wasm ? "application/wasm" : "application/javascript",
            bytes,
            "script",
            event.scriptId,
            JSON.stringify({
              inline: !event.url,
              originalURL: event.url,
              sourceMapURL: event.sourceMapURL ?? "",
            }),
          );
        }),
      );
    }
    // Only inspect storage for documents observed in this tab and allowed in this session.
    const origins = new Map<string, string>(
      [...this.frameUrls.values()]
        .filter((url) => this.io.allows(url))
        .map((url) => [new URL(url).origin, ""] as const),
    );
    for (const [frame, url] of this.frameUrls)
      if (this.io.allows(url)) origins.set(new URL(url).origin, this.frameTargets.get(frame) ?? "");
    for (const [origin, target] of origins) {
      jobs.push(() =>
        this.attempt("cdp-cache-inventory-unavailable", () => this.resources.caches(origin, target)),
      );
    }
    const cookieUrls = [...new Set([...this.frameUrls.values()].filter((url) => this.io.allows(url)))];
    if (cookieUrls.length) jobs.push(() => this.attempt("cdp-cookies-unavailable", async () => {
      const { cookies } = await this.send<Protocol.Network.GetCookiesResponse>("Network.getCookies", { urls: cookieUrls });
      await this.json(cookieUrls[0]!, { format: "CATCHER_COOKIE_STATE_V1", urls: cookieUrls, cookies },
        "storage", "Cookies applicable to observed allowed frame URLs");
    }));
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, jobs.length) }, async () => {
        while (next < jobs.length && this.attached) await jobs[next++]!();
      }),
    );
  }
  async stop() {
    try {
      await this.checkpoint();
    } finally {
      this.stopping = true;
      try {
        await this.network.stop();
        while (this.tasks.size) await Promise.allSettled([...this.tasks]);
      } finally {
        if (this.attached) {
          await chrome.debugger
            .detach({ tabId: this.session.tab })
            .catch(() => {});
          this.attached = false;
        }
        await chrome.storage.session.remove(marker);
      }
    }
  }
}
