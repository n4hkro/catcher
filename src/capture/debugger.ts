import type { Protocol } from "devtools-protocol";
import { LIMITS, type ArtifactPurpose, type Session } from "../core/protocol";
import { endpoint, permissionPattern } from "../core/urls";
import { captureAllows } from "../core/capture-scope";
import { createAssetWriter, noteStorageFailure, saveAsset, writeBatch } from "../storage/database";
import { NetworkCapture, decodeBody, type CaptureIO } from "./network";
import { computedStyles, scopedSnapshot } from "./snapshot";
import { storageExpression } from "./page-state";
import { BrowserResources } from "./resources";
import { FrameArtifacts } from "./frame-artifacts";
import { DeclaredSourceMaps } from "./source-maps";
import { RuntimeState } from "./runtime-state";
import { EventListeners } from "./listeners";
import { NativeObserver } from "./native-observer";
import { frameAccessUrl, sameFrameDocument, type BrowserFrame } from "./frames";
import { captureScheduler, captureWrites, releaseCdpBuffers, reserveCdpBuffer } from "./scheduler";
import { EventJournal } from "./event-journal";
import { StorageBuckets } from "./storage-buckets";

type Target = { url: string; initialized: boolean; type: "page" | "iframe" | "worker" | "service-worker" };
type Context = { url: string; frame: string; internal: boolean; default: boolean };
const workerTarget = (type: Target["type"]) => type === "worker" || type === "service-worker";
export class DebuggerCapture {
  private targets = new Map<string, Target>();
  private contexts = new Map<string, Context>();
  private frameUrls = new Map<string, string>();
  private frameTargets = new Map<string, string>();
  private frames = new Map<string, BrowserFrame>();
  private frameRevision = 0;
  private sheets = new Map<
    string,
    { target: string; header: Protocol.CSS.CSSStyleSheetHeader }
  >();
  private scripts = new Map<
    string,
    { target: string; event: Protocol.Debugger.ScriptParsedEvent }
  >();
  private tasks = new Set<Promise<void>>();
  private jobs: Array<{ code: string; run: () => Promise<void>; current: () => boolean }> = [];
  private network: NetworkCapture;
  private resources: BrowserResources;
  private buckets: StorageBuckets;
  private frameArtifacts: FrameArtifacts;
  private sourceMaps: DeclaredSourceMaps;
  private runtimeState: RuntimeState;
  private listeners: EventListeners;
  private native: NativeObserver;
  private backendNodes = new Map<string, Set<number>>();
  private attached = false;
  private stopping = false;
  private closed = false;
  private nativeDrained = false;
  private permissionEpoch = 0;
  private stopTask?: Promise<void>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private snapshotTask?: Promise<void>;
  private io: CaptureIO;
  get connected() { return this.attached; }
  private readonly marker: string;
  constructor(private session: Session) {
    this.marker = "catcher-debugger-session" + (session.scope === "all-tabs" ? "-" + session.tab : "");
    const journal = new EventJournal((items, document) => captureWrites.run(this.session.tab, () =>
      writeBatch({ session: this.session.id, producer: "debugger", sequence: 0, items },
        { source: "debugger", tab: this.session.tab, frame: -1, document, page: null }, false)));
    this.io = {
      allows: (url) => captureAllows(this.session, url),
      send: <T>(method: string, params?: object, target?: string) =>
        this.send<T>(method, params, target),
      save: (url, mime, bytes, purpose, requestId, label, originalUrl) =>
        this.save(url, mime, bytes, purpose, requestId, label, originalUrl),
      openBody: async (url, mime, requestId) => {
        if (this.session.policy?.largeResponses === "bounded") return null;
        const epoch = this.permissionEpoch;
        if (this.closed || !this.io.allows(url) || !await this.permitted(url)) return null;
        const writer = await captureWrites.run(this.session.tab, () => createAssetWriter(this.session.id, url, mime, this.session.tab, "debugger", { purpose: "response", requestId },
          () => !this.closed && epoch === this.permissionEpoch));
        if (!writer) return null;
        return { get bytes() { return writer.bytes; },
          append: (bytes) => captureWrites.run(this.session.tab, () => writer.append(bytes)),
          finish: (complete) => captureWrites.run(this.session.tab, () => writer.finish(complete)) };
      },
      work: (job) => captureScheduler.run(this.session.tab, job),
      loss: (code, count = 1) => this.io.emit({ kind: "diagnostic", code, count }),
      emit: async (event, document = "", at = Date.now()) => {
        if (this.closed) return;
        await journal.emit(event, document, at).catch(async (error) => { await noteStorageFailure(error); throw error; });
      },
    };
    this.network = new NetworkCapture(this.io);
    this.resources = new BrowserResources(this.io);
    this.buckets = new StorageBuckets(this.io, this.resources);
    this.frameArtifacts = new FrameArtifacts(this.io);
    this.sourceMaps = new DeclaredSourceMaps(this.io);
    this.runtimeState = new RuntimeState(this.io);
    this.listeners = new EventListeners(this.io);
    this.native = new NativeObserver(this.io, session.id + (session.scope === "all-tabs" ? "-" + session.tab : ""));
  }
  invalidatePermissions() { this.permissionEpoch++; }
  private async permitted(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol === "ws:") parsed.protocol = "http:";
    if (parsed.protocol === "wss:") parsed.protocol = "https:";
    return !chrome.permissions?.contains || await chrome.permissions.contains({ origins: [permissionPattern(parsed.origin)] });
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
    void guarded.finally(() => {
      this.tasks.delete(guarded);
      this.drainJobs();
    });
  }
  private schedule(code: string, run: () => Promise<void>, current: () => boolean = () => true) {
    if (this.stopping || !current()) return;
    if (this.jobs.length >= LIMITS.captureTasks * 16) {
      if (current()) this.track(this.io.loss("cdp-" + code + "-queue-limit"));
      return;
    }
    this.jobs.push({ code, run, current });
    this.drainJobs();
  }
  private drainJobs() {
    while (!this.closed && this.tasks.size < LIMITS.captureTasks && this.jobs.length) {
      const job = this.jobs.shift()!;
      if (!job.current()) continue;
      this.track(captureScheduler.run(this.session.tab, async () => { if (!this.closed && job.current()) await job.run(); }).catch(async (error) => {
        if (!job.current()) return;
        await this.io.emit({
          kind: "diagnostic",
          code: "cdp-" + job.code + "-unavailable",
          count: 1,
          detail: String(error).slice(0, 360),
        });
      }));
    }
  }
  private async flushJobs() {
    while ((this.jobs.length || this.tasks.size) && !this.closed) {
      this.drainJobs();
      if (!this.tasks.size) break;
      await Promise.allSettled([...this.tasks]);
    }
  }
  private async save(
    url: string,
    mime: string,
    bytes: Uint8Array<ArrayBuffer>,
    purpose: ArtifactPurpose,
    requestId: string,
    label?: string,
    originalUrl?: string,
  ) {
    const epoch = this.permissionEpoch;
    if (this.closed || url.length > 8192 || !this.io.allows(url) || !await this.permitted(url)) return null;
    return captureWrites.run(this.session.tab, () => saveAsset(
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
        originalUrl,
      },
      () => !this.closed && epoch === this.permissionEpoch,
    )).catch(async (error) => { await noteStorageFailure(error); throw error; });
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
  async start(recover = true) {
    const saved = (recover ? (await chrome.storage.session.get(this.marker))[this.marker] : undefined) as
      | { id?: string; tab?: number }
      | undefined;
    let recovered = false;
    if (saved?.id === this.session.id && saved.tab === this.session.tab) {
      try {
        // Probe without consuming executionContextCreated before the new
        // instance is ready to receive events.
        await this.send("Page.getFrameTree");
        recovered = true;
      } catch (error) {
        // A terminated worker can leave an owned but unusable CDP connection.
        // Only the matching session marker authorizes releasing that connection.
        await this.io.emit({ kind: "diagnostic", code: "cdp-worker-reconnect", count: 1, detail: String(error).slice(0, 360) });
        await chrome.debugger.detach({ tabId: this.session.tab }).catch(() => {});
      }
    }
    if (!recovered)
      await chrome.debugger.attach({ tabId: this.session.tab }, "1.3");
    this.attached = true;
    await chrome.storage.session.set({
      [this.marker]: { id: this.session.id, tab: this.session.tab },
    });
    const tab = await chrome.tabs.get(this.session.tab);
    this.targets.set("", {
      url: tab.url ?? this.session.origin,
      initialized: false,
      type: "page",
    });
    if (recovered) {
      // Domains remain enabled across MV3 worker restarts. Re-enable them from
      // a clean subscription so current worlds/scripts/child targets replay.
      await this.send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
      for (const domain of ["Runtime", "Debugger", "CSS"])
        await this.send(domain + ".disable").catch(() => {});
      await this.send("Storage.disable").catch(() => {});
    }
    await this.initialize("");
    await this.readyDocument();
    this.heartbeat = setInterval(() => {
      if (this.attached && !this.stopping && this.tasks.size < LIMITS.captureTasks)
        this.track(this.native.heartbeat(this.defaultContexts()));
    }, 10_000);
    if (recovered) await this.io.emit({ kind: "diagnostic", code: "cdp-worker-recovered", count: 1, outcome: "recovered" });
    this.track(this.snapshot());
  }
  private async initialize(target: string) {
    const entry = this.targets.get(target);
    if (!entry || entry.initialized) return;
    entry.initialized = true;
    try {
      if (reserveCdpBuffer(this, target, LIMITS.cdpBuffer, LIMITS.cdpGlobalBuffer)) await this.send(
        "Network.enable",
        {
          maxTotalBufferSize: LIMITS.cdpBuffer,
          maxResourceBufferSize: LIMITS.cdpBuffer,
          maxPostDataSize: LIMITS.asset,
        },
        target,
      );
      else await this.io.loss("cdp-global-network-buffer-unavailable");
      // Chromium 159's durable store returns an empty bufferedData for an
      // already-started response stream, silently losing its first bytes.
      // Disable it explicitly (also on recovery) and use the renderer buffer.
      await this.send("Network.configureDurableMessages", {}, target).catch(() => {});
      for (const method of [
        // Source labels are page-controlled; establish browser context origins
        // before CSS.enable and Debugger.enable deliver existing sources.
        "Runtime.enable",
        // chrome.debugger does not expose DOMStorage. NativeObserver records
        // supported Storage method calls; isolated snapshots retain full state.
        ...(workerTarget(entry.type) ? [] : ["Page.enable", "DOM.enable", "CSS.enable"]),
        "Debugger.enable",
      ]) {
        await this.attempt("cdp-" + method.replace(".", "-") + "-unavailable",
          async () => { await this.send(method, {}, target); });
      }
      if (!workerTarget(entry.type)) await this.attempt("native-observer-unavailable", () =>
        this.native.install(target, false, this.session.origins, this.session.scope === "all-tabs"));
      await this.send(
        "Target.setAutoAttach",
        {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: true,
          filter: [
            { type: "iframe" },
            { type: "worker" },
            { type: "shared_worker" },
            { type: "service_worker" },
            { exclude: true },
          ],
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
    // Evaluating JS in a worker held at its initial debugger barrier crashes
    // Chromium 159's renderer. Enable network/debugger before resuming, then
    // install the optional native observer once the worker is runnable.
    if (workerTarget(entry.type)) await this.attempt("native-observer-unavailable", () =>
      this.native.install(target, true, this.session.origins, this.session.scope === "all-tabs"));
  }
  update(session: Session) {
    this.session = session;
    for (const [target, entry] of this.targets)
      if (!entry.initialized && (entry.type === "iframe" || this.io.allows(entry.url)))
        this.track(entry.type === "iframe" ? this.initializeFrame(target) : this.initialize(target));
      else if (entry.initialized)
        this.track(this.native.install(target, workerTarget(entry.type), session.origins, session.scope === "all-tabs"));
  }
  private rememberFrame(frame: BrowserFrame, target: string) {
    this.frames.set(frame.id, frame);
    this.frameUrls.set(frame.id, frame.url);
    this.frameTargets.set(frame.id, target);
  }
  private async proveLocalFrame(frame: BrowserFrame, target: string): Promise<BrowserFrame> {
    if (!this.io.allows(frame.url) && !/^(about:(blank|srcdoc)([?#]|$)|blob:)/.test(frame.url)) return frame;
    // Chrome 158 reports :// for some inherited frames in Page.getFrameTree.
    // Read the browser-created isolated world; never infer permission from the
    // parent's URL or a page-controlled sourceURL label.
    const world = await this.send<Protocol.Page.CreateIsolatedWorldResponse>("Page.createIsolatedWorld",
      { frameId: frame.id, worldName: "catcher-origin-proof", grantUniveralAccess: false }, target);
    const response = await this.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
      expression: "({url:location.href,origin:globalThis.origin})", contextId: world.executionContextId,
      returnByValue: true, silent: true,
    }, target);
    const value = response.result.value as { url?: string; origin?: string } | undefined;
    if (!response.exceptionDetails && value?.url && value.origin && sameFrameDocument(frame, value.url))
      return { ...frame, securityOrigin: value.origin };
    return { ...frame, securityOrigin: "null" };
  }
  private captureStylesheet(target: string, header: Protocol.CSS.CSSStyleSheetHeader) {
    const contextEntry = [...this.contexts.entries()].find(([key, value]) =>
      key.startsWith(target + "\0") && value.frame === header.frameId && value.default && !value.internal);
    const context = contextEntry?.[1];
    if (!context || !this.io.allows(context.url)) return;
    const url = header.sourceURL || this.frameUrls.get(header.frameId) || context.url;
    if (!this.io.allows(url)) return;
    const current = () => this.attached && this.contexts.get(contextEntry![0]) === context &&
      this.sheets.get(target + "\0" + header.styleSheetId)?.header === header && this.io.allows(context.url);
    this.schedule("stylesheet", async () => {
      if (!current()) return;
      if (!this.io.allows(context.url)) return;
      const { text } = await this.send<Protocol.CSS.GetStyleSheetTextResponse>(
        "CSS.getStyleSheetText", { styleSheetId: header.styleSheetId }, target,
      );
      if (!current()) return;
      await this.save(url, "text/css", new TextEncoder().encode(text), "stylesheet",
        header.styleSheetId, header.isConstructed ? "Constructed stylesheet" : "CSSOM stylesheet");
      if (header.sourceMapURL && current()) this.schedule("source-map", () => this.sourceMaps.capture(header.sourceMapURL!, url), current);
    }, current);
  }
  private captureScript(target: string, event: Protocol.Debugger.ScriptParsedEvent) {
    const context = this.contexts.get(target + "\0" + event.executionContextId);
    if (event.url.startsWith("catcher://") || !context || context.internal || !this.io.allows(context.url)) return;
    const url = !event.url || /^(?:blob:|wasm:)/.test(event.url)
      ? context?.url || this.frameUrls.get(context?.frame ?? "") || this.targets.get(target)?.url || ""
      : event.url;
    if (!this.io.allows(url)) return;
    const current = () => this.attached && this.contexts.get(target + "\0" + event.executionContextId) === context &&
      this.targets.has(target) && this.io.allows(context.url);
    this.schedule("script", async () => {
      if (!current()) return;
      const { scriptSource, bytecode } = await this.send<Protocol.Debugger.GetScriptSourceResponse>(
        "Debugger.getScriptSource", { scriptId: event.scriptId }, target,
      );
      const wasm = event.scriptLanguage === "WebAssembly";
      if (!wasm && scriptSource.length > LIMITS.asset)
        throw Error("Script source exceeds asset budget: " + event.scriptId);
      const bytes = wasm
        ? decodeBody(bytecode ?? "", true, LIMITS.asset)
        : new TextEncoder().encode(scriptSource);
      if (!bytes || (wasm && !bytecode))
        throw Error("Script source unavailable or exceeds asset budget: " + event.scriptId);
      if (!current()) return;
      await this.save(url, wasm ? "application/wasm" : "application/javascript", bytes,
        "script", event.scriptId, JSON.stringify({
          inline: !event.url, originalURL: event.url, sourceMapURL: event.sourceMapURL ?? "",
        }));
      if (event.sourceMapURL && current()) this.schedule("source-map", () => this.sourceMaps.capture(event.sourceMapURL!, url), current);
    }, current);
  }
  private frameDiagnostic(code: string, frame: BrowserFrame, target: string, detail: string) {
    return this.io.emit({
      kind: "diagnostic", code, count: 1, detail: detail.slice(0, 360),
      outcome: code.includes("origin") || code.endsWith("excluded") ? "not-permitted" : "loss",
      url: endpoint(frame.url), rawUrl: frame.url.slice(0, 8192),
      frameId: frame.id.slice(0, 120), targetSession: (target || "root").slice(0, 120),
      ...(frame.securityOrigin !== undefined ? { securityOrigin: frame.securityOrigin.slice(0, 300) } : {}),
    }, frame.id);
  }
  private async initializeFrame(target: string) {
    const entry = this.targets.get(target);
    if (!entry || entry.initialized) return;
    let frame: BrowserFrame = { id: target, url: entry.url };
    try {
      const { frameTree } = await this.send<Protocol.Page.GetFrameTreeResponse>("Page.getFrameTree", {}, target);
      frame = await this.proveLocalFrame(frameTree.frame, target);
      this.rememberFrame(frame, target);
      entry.url = frame.url;
      if (frameAccessUrl(frame, (url) => this.io.allows(url))) {
        await this.initialize(target);
        return;
      }
      await this.frameDiagnostic("cdp-frame-origin-unavailable", frame, target,
        "Frame URL or browser security origin is outside session origins");
    } catch (error) {
      await this.frameDiagnostic("cdp-frame-origin-unavailable", frame, target, String(error));
    } finally {
      // Metadata reads must not leave a rejected or failed target paused.
      if (!entry.initialized) await this.send<void>("Runtime.runIfWaitingForDebugger", {}, target).catch(() => {});
    }
  }
  handle(
    source: chrome.debugger.DebuggerSession,
    method: string,
    raw: unknown,
  ) {
    if (!this.attached || this.closed || source.tabId !== this.session.tab)
      return;
    const target = source.sessionId ?? "";
    if (this.stopping) {
      // Auto-attach may have paused a target immediately before Stop. Resume it
      // even though no new collectors are admitted.
      if (method === "Target.attachedToTarget") {
        const id = (raw as Protocol.Target.AttachedToTargetEvent).sessionId;
        this.track(this.send<void>("Runtime.runIfWaitingForDebugger", {}, id).catch(() => {}));
        return;
      }
      // The hook stop command drains Blob promises and queued Storage records.
      // Those already admitted observations still arrive via binding events.
      if (method !== "Runtime.bindingCalled" || this.nativeDrained) return;
    }
    if (this.targets.get(target)?.initialized && method.startsWith("Storage.storageBucket")) {
      this.track(this.buckets.handle(method, raw, target)); return;
    }
    if (method === "Target.attachedToTarget") {
      const p = raw as Protocol.Target.AttachedToTargetEvent;
      if (this.targets.size >= 128) {
        this.track(this.io.loss("cdp-frame-limit"));
        this.track(this.send<void>("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {}));
        return;
      }
      const type: Target["type"] =
        p.targetInfo.type === "service_worker"
          ? "service-worker"
          : p.targetInfo.type === "iframe"
            ? "iframe"
            : "worker";
      let targetUrl = p.targetInfo.url;
      if (workerTarget(type) && targetUrl.startsWith("blob:")) {
        try { targetUrl = new URL(targetUrl).origin; } catch { /* opaque worker */ }
      }
      this.targets.set(p.sessionId, {
        url: targetUrl,
        initialized: false,
        type,
      });
      if (type === "iframe")
        this.track(this.initializeFrame(p.sessionId));
      else if (this.io.allows(targetUrl))
        this.track(this.initialize(p.sessionId));
      else {
        this.track(this.frameDiagnostic("cdp-frame-origin-unavailable",
          { id: p.targetInfo.targetId, url: p.targetInfo.url }, p.sessionId, "Worker origin is outside session origins"));
        this.track(this.send<void>("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {}));
      }
      return;
    }
    if (method === "Target.detachedFromTarget") {
      this.frameRevision++;
      const id = (raw as Protocol.Target.DetachedFromTargetEvent).sessionId;
      this.network.detach(id);
      this.track(this.buckets.detach(id));
      releaseCdpBuffers(this, LIMITS.cdpBuffer, id);
      this.targets.delete(id);
      this.backendNodes.delete(id);
      for (const [key, value] of this.sheets)
        if (value.target === id) this.sheets.delete(key);
      for (const [key, value] of this.scripts)
        if (value.target === id) this.scripts.delete(key);
      for (const key of this.contexts.keys())
        if (key.startsWith(id + "\0")) this.contexts.delete(key);
      for (const [frame, owner] of this.frameTargets)
        if (owner === id) { this.frameTargets.delete(frame); this.frameUrls.delete(frame); this.frames.delete(frame); }
      return;
    }
    if (!this.targets.get(target)?.initialized) return;
    this.network.handle(method, raw, target);
    if (method === "Page.frameDetached") {
      this.frameRevision++;
      const id = (raw as Protocol.Page.FrameDetachedEvent).frameId;
      this.frameUrls.delete(id);
      this.frameTargets.delete(id);
      this.frames.delete(id);
    }
    if (method === "Page.frameNavigated") {
      this.frameRevision++;
      const frame = (raw as Protocol.Page.FrameNavigatedEvent).frame;
      this.rememberFrame(frame, target);
      // Stylesheet IDs are renderer-specific and become invalid after document navigation.
      for (const [key, sheet] of this.sheets)
        if (sheet.header.frameId === frame.id) this.sheets.delete(key);
      if (!frame.parentId) this.targets.get(target)!.url = frame.url;
    }
    if (method === "Runtime.executionContextCreated") {
      const c = (raw as Protocol.Runtime.ExecutionContextCreatedEvent).context;
      const aux = c.auxData as { frameId?: string; isDefault?: boolean } | undefined;
      this.contexts.set(target + "\0" + c.id, {
        url: c.origin,
        frame: aux?.frameId ?? "",
        internal: c.name === "catcher-storage" || c.name === "catcher-origin-proof",
        default: aux?.isDefault ?? workerTarget(this.targets.get(target)?.type ?? "page"),
      });
      if (aux?.isDefault && this.io.allows(c.origin) && !workerTarget(this.targets.get(target)!.type))
        this.track(this.native.ensure({ id: c.id, target }, this.session.origins, this.session.scope === "all-tabs")
          .catch(() => {})); // A context can disappear during navigation; readyDocument retries current worlds.
    }
    if (method === "Runtime.bindingCalled") {
      const event = raw as Protocol.Runtime.BindingCalledEvent;
      const context = this.contexts.get(target + "\0" + event.executionContextId);
      const frame = context && this.frames.get(context.frame);
      const url = frame ? frameAccessUrl(frame, (raw) => this.io.allows(raw)) : context?.url;
      if (context?.default && this.io.allows(context.url) && url && event.name === this.native.binding) {
        if (this.tasks.size < LIMITS.captureTasks) this.track(this.native.receive(event, url, target));
        else this.track(this.io.loss("native-resource-backpressure"));
      }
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
      if (this.sheets.size < LIMITS.sourceRegistry)
        this.sheets.set(target + "\0" + header.styleSheetId, {
          target,
          header,
        });
      else this.track(this.io.loss("cdp-stylesheet-limit"));
      this.captureStylesheet(target, header);
    }
    if (method === "CSS.styleSheetRemoved")
      this.sheets.delete(
        target +
          "\0" +
          (raw as Protocol.CSS.StyleSheetRemovedEvent).styleSheetId,
      );
    if (method === "CSS.styleSheetChanged") {
      const id = (raw as Protocol.CSS.StyleSheetChangedEvent).styleSheetId;
      const entry = this.sheets.get(target + "\0" + id);
      if (entry) this.captureStylesheet(target, entry.header);
    }
    if (method === "Debugger.scriptParsed") {
      const event = raw as Protocol.Debugger.ScriptParsedEvent;
      if (event.url.startsWith("catcher://") || this.contexts.get(target + "\0" + event.executionContextId)?.internal) return;
      if (this.scripts.size < LIMITS.sourceRegistry)
        this.scripts.set(target + "\0" + event.scriptId, { target, event });
      else this.track(this.io.loss("cdp-script-limit"));
      this.captureScript(target, event);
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
      if (url && !context?.internal && this.io.allows(url))
        this.schedule("console", () => this.json(url, { method, event: raw }, "console", method));
    }
  }
  async detached(tab: number, reason: string) {
    if (tab !== this.session.tab || !this.attached || this.stopping) return;
    this.attached = false;
    releaseCdpBuffers(this, LIMITS.cdpBuffer);
    clearInterval(this.heartbeat);
    if (reason !== "tab_closed" && reason !== "target_closed")
      await this.io.loss("cdp-detached-" + reason.slice(0, 40));
    await this.network.stop();
    await chrome.storage.session.remove(this.marker);
  }
  private defaultContexts() {
    return [...this.contexts.entries()].filter(([, c]) => c.default && this.io.allows(c.url)).map(([key]) => {
      const [target, id] = key.split("\0");
      return { target: target!, id: Number(id) };
    });
  }
  async readyDocument() {
    let ready = 0;
    for (const context of this.defaultContexts()) {
      if (workerTarget(this.targets.get(context.target)?.type ?? "page")) continue;
      await this.attempt("native-observer-unavailable", () =>
        this.native.ensure(context, this.session.origins, this.session.scope === "all-tabs").then(() => { ready++; }));
    }
    return ready;
  }
  snapshot(): Promise<void> {
    if (this.stopping || this.closed) return this.snapshotTask ?? Promise.resolve();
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
  private async attempt(code: string, action: () => Promise<void>, current: () => boolean = () => true) {
    try {
      await action();
    } catch (error) {
      if (!current()) return;
      await this.io.emit({
        kind: "diagnostic",
        code,
        count: 1,
        outcome: /wasn't found|was not found|not supported|Unknown method|Method not found/i.test(String(error)) ? "not-supported" : "loss",
        detail: String(error).slice(0, 360),
      });
    }
  }
  private async takeSnapshot() {
    if (!this.attached) return;
    for (const [target, entry] of this.targets) {
      if (!entry.initialized || workerTarget(entry.type)) continue;
      const revision = this.frameRevision;
      const snapshotCurrent = () => this.attached && this.frameRevision === revision;
      let pageUrl: string | null = null;
      const snapshotFrames = new Map<string, BrowserFrame>();
      const excludedFrames = new Map<string, { frame: BrowserFrame; target: string }>();
      const rememberTree = async (tree: Protocol.Page.FrameTree, owner: string) => {
        const frame = await this.proveLocalFrame(tree.frame, owner).catch(() => ({ ...tree.frame, securityOrigin: "null" }));
        if (this.frameRevision !== revision || !this.attached) return;
        this.rememberFrame(frame, owner);
        snapshotFrames.set(frame.id, frame);
        if (!frameAccessUrl(frame, (url) => this.io.allows(url)))
          excludedFrames.set(frame.id, { frame, target: owner });
        for (const child of tree.childFrames ?? []) await rememberTree(child, owner);
      };
      await this.attempt("cdp-frame-tree-unavailable", async () => {
        const result = await this.send<Protocol.Page.GetFrameTreeResponse>(
          "Page.getFrameTree",
          {},
          target,
        );
        entry.url = result.frameTree.frame.url;
        await rememberTree(result.frameTree, target);
        if (this.frameRevision !== revision || !this.attached) {
          await this.io.emit({ kind: "diagnostic", code: "snapshot-document-changed", count: 1, outcome: "partial",
            detail: "Frame tree changed while its origins were being verified; stale frames were discarded." });
          return;
        }
        // Navigation can replace a renderer without an individual detach for every old frame.
        for (const [id, owner] of this.frameTargets) if (owner === target && !snapshotFrames.has(id)) {
          this.frameTargets.delete(id); this.frameUrls.delete(id); this.frames.delete(id);
        }
        const root = snapshotFrames.get(result.frameTree.frame.id);
        pageUrl = root ? frameAccessUrl(root, (url) => this.io.allows(url)) : null;
      }, snapshotCurrent);
      if (!pageUrl) continue;
      if (!target) {
        // Page.getFrameTree omits out-of-process frames. MHTML includes them,
        // so verify every attached iframe target, including rejected targets.
        for (const [owner, child] of [...this.targets]) {
          if (!owner || child.type !== "iframe") continue;
          try {
            const { frameTree } = await this.send<Protocol.Page.GetFrameTreeResponse>("Page.getFrameTree", {}, owner);
            child.url = frameTree.frame.url;
            await rememberTree(frameTree, owner);
          } catch (error) {
            const frame = { id: owner, url: child.url };
            excludedFrames.set(owner, { frame, target: owner });
            await this.frameDiagnostic("cdp-frame-tree-unavailable", frame, owner, String(error));
          }
        }
        if (!excludedFrames.size)
          await this.attempt("cdp-mhtml-unavailable", async () => {
            const { data } =
              await this.send<Protocol.Page.CaptureSnapshotResponse>(
                "Page.captureSnapshot",
                { format: "mhtml" },
              );
            await this.save(
              pageUrl!,
              "multipart/related",
              new TextEncoder().encode(data),
              "mhtml",
              "",
              "Rendered page archive",
            );
          });
        else for (const { frame, target: owner } of excludedFrames.values())
          await this.frameDiagnostic("mhtml-frame-origin-unavailable", frame, owner,
            "MHTML skipped because this frame's security origin is unverified or outside session origins");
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
              pageUrl!,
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
        const allowsDocument = (url: string, frameId: string) => {
          const frame = snapshotFrames.get(frameId);
          return Boolean(frame && sameFrameDocument(frame, url) && frameAccessUrl(frame, (raw) => this.io.allows(raw)));
        };
        const scoped = scopedSnapshot(snapshot, allowsDocument);
        this.backendNodes.set(target, new Set(scoped.documents.flatMap((d) => d.nodes.backendNodeId ?? [])));
        for (const document of snapshot.documents) {
          const url = snapshot.strings[document.documentURL] ?? "";
          const frameId = snapshot.strings[document.frameId] ?? "";
          if (allowsDocument(url, frameId)) continue;
          const frame = snapshotFrames.get(frameId);
          await this.frameDiagnostic("cdp-snapshot-frame-excluded", { ...frame, id: frameId, url }, target,
            "DOM document has an excluded origin or changed since the frame tree was read");
        }
        await this.json(
          pageUrl!,
          { ...scoped, computedStyles, targetSession: target || "root" },
          "dom",
          "DOM, text, shadow trees, layout and computed styles",
        );
      }, snapshotCurrent);
      await this.attempt("renderer-resource-tree-unavailable", () => this.resources.renderer(target));
    }
    // Limit concurrency so large styles/source bundles cannot flood the worker.
    const jobs: Array<() => Promise<void>> = [];
    for (const [frameId] of this.frameUrls) {
      const frame = this.frames.get(frameId);
      const url = frame && frameAccessUrl(frame, (raw) => this.io.allows(raw));
      if (!frame || !url) continue;
      const target = this.frameTargets.get(frameId) ?? "";
      const stillCurrent = () => this.attached && this.frames.get(frameId) === frame && !!frameAccessUrl(frame, (raw) => this.io.allows(raw)) && !this.closed;
      jobs.push(() =>
        this.attempt("cdp-accessibility-unavailable", async () => {
          if (!stillCurrent()) return;
          const tree =
            await this.send<Protocol.Accessibility.GetFullAXTreeResponse>(
              "Accessibility.getFullAXTree",
              { frameId },
              target,
            );
          if (!stillCurrent()) return;
          await this.json(
            url,
            { frameId, ...tree },
            "accessibility",
            "Browser accessibility tree",
          );
        }, stillCurrent),
      );
      jobs.push(() =>
        this.attempt("cdp-storage-unavailable", async () => {
          if (!stillCurrent()) return;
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
          if (!stillCurrent()) return;
          const defaultContext = [...this.contexts.entries()].find(([key, c]) =>
            key.startsWith(target + "\0") && c.frame === frameId && c.default && this.io.allows(c.url));
          if (defaultContext) {
            const contextId = Number(defaultContext[0].split("\0")[1]);
            await this.attempt("runtime-state-unavailable", () =>
              this.runtimeState.capture(contextId, url, target, world.executionContextId));
            await this.attempt("event-listeners-unavailable", () =>
              this.listeners.capture(contextId, url, target, (id) => {
                const script = this.scripts.get(target + "\0" + id)?.event;
                if (!script) return;
                const c = this.contexts.get(target + "\0" + script.executionContextId);
                if (!c?.default || !this.io.allows(c.url)) return;
                return { url: script.url || this.frameUrls.get(c.frame) || c.url,
                  frame: c.frame, sourceMapURL: script.sourceMapURL ?? "" };
              }, this.backendNodes.get(target)));
          }
          await this.attempt("cdp-opfs-unavailable", () =>
            this.frameArtifacts.fileSystem(world.executionContextId, target, { frame, url, current: stillCurrent }));
          await this.attempt("cdp-generated-unavailable", () =>
            this.frameArtifacts.generated(world.executionContextId, target, { frame, url, current: stillCurrent }));
          await this.attempt("storage-buckets-unavailable", () => this.buckets.snapshot(frameId, url, target, stillCurrent));
          if (!stillCurrent()) return;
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
          if (!stillCurrent() || !sameFrameDocument(frame, value.url)) throw Error("Storage frame document changed");
          if (value.errors.length)
            await this.io.loss("storage-partial", value.errors.length);
          if (value.truncated)
            await this.io.loss("storage-budget", value.truncated);
          await this.json(
            url,
            response.result.value,
            "storage",
            "Web storage values, IndexedDB schemas and records",
          );
        }, stillCurrent),
      );
    }
    for (const [key, context] of this.contexts) {
      const [target, id] = key.split("\0");
      if (workerTarget(this.targets.get(target!)?.type ?? "page") && context.default && this.io.allows(context.url))
        jobs.push(() => this.attempt("runtime-state-unavailable", () =>
          this.runtimeState.capture(Number(id), context.url, target)));
    }
    // CSS and script contents are captured at their CDP events and retained in
    // the bounded FIFO; rereading only at a checkpoint misses transient files.
    // Only inspect storage for documents observed in this tab and allowed in this session.
    const origins = new Map<string, string>();
    const cookieUrls: string[] = [];
    for (const [frameId, frame] of this.frames) {
      const url = frameAccessUrl(frame, (raw) => this.io.allows(raw));
      if (!url) continue;
      const origin = new URL(url).origin;
      const target = this.frameTargets.get(frameId) ?? "";
      // Prefer the main renderer; an excluded OOPIF must not take ownership
      // of the origin's cache/cookie read just because its URL matches it.
      if (!origins.has(origin) || !target) origins.set(origin, target);
      if (this.io.allows(frame.url) && !cookieUrls.includes(frame.url)) cookieUrls.push(frame.url);
    }
    for (const [origin, target] of origins) {
      jobs.push(() =>
        this.attempt("cdp-cache-inventory-unavailable", () => this.resources.caches(origin, target)),
      );
    }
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
  stop(snapshot = true) {
    return this.stopTask ??= this.stopOnce(snapshot);
  }
  private async stopOnce(snapshot: boolean) {
    // Close event admission before awaiting anything; accepted jobs may drain.
    this.stopping = true;
    clearInterval(this.heartbeat);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timeout = false;
    let stage = "network";
    try {
      const nativeStop = this.native.stop(this.defaultContexts()).catch(() => this.io.loss("native-observer-stop-error"))
        .finally(() => { this.nativeDrained = true; });
      const drain = (async () => {
        // Finalize accepted network bodies before optional snapshots can exhaust the deadline.
        await this.network.stop();
        stage = "snapshot";
        await this.snapshotTask;
        if (snapshot) await this.takeSnapshot();
        stage = "native";
        await nativeStop;
        stage = "jobs";
        await this.flushJobs();
      })();
      await Promise.race([drain, new Promise<void>((resolve) => {
        timer = setTimeout(() => { timeout = true; resolve(); }, 20_000);
      })]);
      if (timeout) await this.io.emit({ kind: "diagnostic", code: "cdp-stop-deadline", count: 1, outcome: "partial",
        detail: `Stop deadline at ${stage}; network ${JSON.stringify(this.network.workload)}; queue ${JSON.stringify(captureScheduler.state)}. Durable prefixes remain partial; late results fenced.` });
    } finally {
        clearTimeout(timer);
        await this.buckets.stop();
        this.closed = true;
        releaseCdpBuffers(this, LIMITS.cdpBuffer);
        this.jobs = [];
        if (this.attached) {
          await chrome.debugger
            .detach({ tabId: this.session.tab })
            .catch(() => {});
          this.attached = false;
        }
        await chrome.storage.session.remove(this.marker);
    }
  }
}
