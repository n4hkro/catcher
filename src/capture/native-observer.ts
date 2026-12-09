import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import { decodeBody, type CaptureIO } from "./network";

export interface NativeConfig {
  binding: string; control: string; origins: string[];
  allOrigins?: boolean;
  fileBytes: number; bytes: number; files: number;
  storageEvents?: number; storageBytes?: number;
  leaseMilliseconds?: number;
}

/** Self-contained main-world observer, installed before page/worker startup.
 * Native calls run once with their original receiver/arguments/return/errors.
 * Retains immutable Blob bytes, literal shaders and primitive Storage arguments.
 */
export function installNativeObserver(config: NativeConfig) {
  const root = globalThis as unknown as Record<string, unknown>;
  // Window.origin also covers inherited about:blank/srcdoc and rejects opaque
  // sandboxed documents; workers fall back to their own location origin.
  const origin = typeof globalThis.origin === "string" ? globalThis.origin : location.origin;
  if (config.allOrigins ? !/^https?:\/\//.test(origin) : !config.origins.includes(origin)) return;
  const previous = Object.getOwnPropertyDescriptor(root, config.control)?.value;
  if (typeof previous === "function") previous();
  const binding = Object.getOwnPropertyDescriptor(root, config.binding)?.value as ((text: string) => void) | undefined;
  if (typeof binding !== "function") return;
  const stringify = JSON.stringify, apply = Reflect.apply, descriptor = Object.getOwnPropertyDescriptor, define = Object.defineProperty, setPrototype = Object.setPrototypeOf;
  const blobSize = descriptor(Blob.prototype, "size")!.get!;
  const blobType = descriptor(Blob.prototype, "type")!.get!;
  const blobRead = Blob.prototype.arrayBuffer;
  const encoder = new TextEncoder();
  const seen = new WeakSet<object>(), shaders = new WeakMap<object, number>(), sources = new Set<string>();
  const tasks = new Set<Promise<void>>(), restore: Array<() => void> = [], reported = new Set<string>();
  let accepting = true, bytes = 0, files = 0, sequence = 0, nextShader = 0;
  let storageEvents = 0, storageBytes = 0;
  const clock = Date.now.bind(Date);
  let windowStart = clock();
  function renewBudget() {
    if (clock() - windowStart < 1000) return;
    windowStart = clock(); bytes = files = storageEvents = storageBytes = 0;
    reported.clear(); sources.clear();
  }
  let lease: ReturnType<typeof setTimeout> | undefined;
  function send(value: object) { try { binding!(stringify(setPrototype(value, null))); } catch { /* bridge detached */ } }
  function loss(code: string) {
    if (reported.has(code)) return;
    reported.add(code);
    send({ kind: "diagnostic", code });
  }
  function reserve(size: number) {
    renewBudget();
    if (!accepting) return false;
    if (size > config.fileBytes) { loss("native-resource-size"); return false; }
    if (files >= config.files || bytes + size > config.bytes) { loss("native-resource-budget"); return false; }
    files++; bytes += size;
    return true;
  }
  function patch(owner: object | undefined, name: string, observe: (args: unknown[], value: unknown, receiver: unknown) => void) {
    if (!owner) return;
    const d = descriptor(owner, name);
    if (!d || typeof d.value !== "function" || !d.configurable && !d.writable) return;
    const original = d.value;
    const wrapper = function(this: unknown, ...args: unknown[]) {
      const value = apply(original, this, args);
      if (accepting) try { observe(args, value, this); } catch { loss("native-observer-read-failed"); }
      return value;
    };
    try {
      define(wrapper, "name", { value: original.name, configurable: true });
      define(wrapper, "length", { value: original.length, configurable: true });
      define(owner, name, { ...d, value: wrapper });
      restore.push(() => { if (descriptor(owner, name)?.value === wrapper) define(owner, name, d); });
    } catch { loss("native-observer-install-failed"); }
  }
  const storage = descriptor(root, "Storage")?.value;
  if (storage?.prototype) {
    const areas = new Map<unknown, string>();
    for (const name of ["localStorage", "sessionStorage"]) {
      try {
        const d = descriptor(root, name);
        if (d?.get && !Function.prototype.toString.call(d.get).includes("[native code]")) {
          loss("native-storage-accessor"); continue;
        }
        const area = d && ("value" in d ? d.value : d.get && apply(d.get, root, []));
        if (area) areas.set(area, name);
      } catch { /* Storage access may be denied for this document. */ }
    }
    const primitive = (value: unknown) => value === null || !["object", "function", "symbol"].includes(typeof value);
    for (const method of ["setItem", "removeItem", "clear"]) patch(storage.prototype, method, (args, _value, receiver) => {
      renewBudget();
      const area = areas.get(receiver);
      if (!area) return;
      // Object conversion already ran inside the native call. Never run it twice.
      if (method !== "clear" && (!primitive(args[0]) || method === "setItem" && !primitive(args[1]))) {
        loss("native-storage-nonliteral"); return;
      }
      const key = method === "clear" ? null : `${args[0]}`;
      const value = method === "setItem" ? `${args[1]}` : null;
      if ((key?.length ?? 0) + (value?.length ?? 0) > config.fileBytes) { loss("native-storage-size"); return; }
      const message = { kind: "storage", area, method, key, value, sequence: ++sequence, at: Date.now() };
      const size = encoder.encode(stringify(setPrototype(message, null))).length;
      if (size > config.fileBytes) { loss("native-storage-size"); return; }
      if (storageEvents >= (config.storageEvents ?? 2048) || storageBytes + size > (config.storageBytes ?? config.bytes)) {
        loss("native-storage-budget"); return;
      }
      storageEvents++; storageBytes += size;
      send(message);
    });
  }
  patch(URL, "createObjectURL", (args, value) => {
    const blob = args[0] as object;
    let size: number;
    try { size = apply(blobSize, blob, []); } catch { return; } // MediaSource has no Blob bytes.
    if (seen.has(blob)) return;
    if (tasks.size >= 4) { loss("native-resource-backpressure"); return; }
    if (!reserve(size)) return;
    seen.add(blob);
    const mime = String(apply(blobType, blob, []) || "application/octet-stream").slice(0, 120);
    const id = ++sequence, at = Date.now();
    const task = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const data = await Promise.race([
          apply(blobRead, blob, []) as Promise<ArrayBuffer>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("Blob read timeout")), 4000); }),
        ]);
        const view = new Uint8Array(data);
        let binary = "";
        for (let i = 0; i < view.length; i += 8192) binary += String.fromCharCode(...view.subarray(i, i + 8192));
        send({ kind: "blob", mime, data: btoa(binary), originalURL: String(value).slice(0, 8192), sequence: id, at });
      } catch { loss("native-blob-unavailable"); }
      finally { clearTimeout(timer); }
    })();
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
  });
  function shader(source: unknown, object: unknown, language: string) {
    if (typeof source !== "string") { loss("native-shader-nonliteral"); return; }
    const signature = language + "\0" + source;
    if (sources.has(signature)) return;
    if (source.length > config.fileBytes) { loss("native-resource-size"); return; }
    if (!reserve(encoder.encode(source).length)) return;
    sources.add(signature);
    let shaderId = 0;
    if (object && typeof object === "object") {
      shaderId = shaders.get(object) ?? ++nextShader;
      shaders.set(object, shaderId);
    }
    send({ kind: "shader", mime: language === "wgsl" ? "text/wgsl" : "text/x-glsl",
      data: source, language, shaderId, sequence: ++sequence, at: Date.now() });
  }
  for (const name of ["WebGLRenderingContext", "WebGL2RenderingContext"]) {
    const constructor = descriptor(root, name)?.value;
    patch(constructor?.prototype, "shaderSource", (args) => shader(args[1], args[0], "glsl"));
  }
  const device = descriptor(root, "GPUDevice")?.value;
  patch(device?.prototype, "createShaderModule", (args, value) => {
    if (!args[0] || typeof args[0] !== "object") return;
    const code = descriptor(args[0], "code");
    if (code && "value" in code) shader(code.value, value, "wgsl");
    else loss("native-shader-accessor");
  });
  // Observe successful sends without consuming incoming messages or touching
  // ICE/media. Do not serialize user objects or add another native send call.
  const channel = descriptor(root, "RTCDataChannel")?.value;
  const channels = new WeakMap<object, number>(); let nextChannel = 0;
  patch(channel?.prototype, "send", (args, _value, receiver) => {
    if (!receiver || typeof receiver !== "object") return;
    renewBudget();
    let size: number;
    if (typeof args[0] === "string") size = encoder.encode(args[0]).length;
    else if (ArrayBuffer.isView(args[0])) {
      // Native typed-array getters avoid a page-defined byteLength accessor.
      const prototype = args[0] instanceof DataView ? DataView.prototype : Object.getPrototypeOf(Uint8Array.prototype);
      size = apply(descriptor(prototype, "byteLength")!.get!, args[0], []);
    } else {
      try { size = apply(descriptor(ArrayBuffer.prototype, "byteLength")!.get!, args[0], []); }
      catch { try { size = apply(blobSize, args[0], []); } catch { loss("native-rtc-size-unavailable"); return; } }
    }
    if (++storageEvents > (config.storageEvents ?? 2048)) { loss("native-rtc-metadata-budget"); return; }
    const id = channels.get(receiver) ?? ++nextChannel; channels.set(receiver, id);
    send({ kind: "webrtc-data", channel: id, bytes: size, sequence: ++sequence });
  });
  const stop = () => {
    accepting = false;
    clearTimeout(lease);
    for (const undo of restore.reverse()) try { undo(); } catch { /* site changed a descriptor */ }
    restore.length = 0;
    sources.clear();
    if (descriptor(root, config.control)?.value === control) delete root[config.control];
    return Promise.allSettled([...tasks]).then(() => undefined);
  };
  const control = (command?: string) => {
    if (command !== "ping") return stop();
    clearTimeout(lease);
    lease = setTimeout(stop, config.leaseMilliseconds ?? 30_000);
  };
  lease = setTimeout(stop, config.leaseMilliseconds ?? 30_000);
  define(root, config.control, { value: control, configurable: true });
}

export class NativeObserver {
  private stopping = false;
  private operations = new Set<Promise<unknown>>();
  private track<T>(operation: Promise<T>) {
    this.operations.add(operation);
    void operation.then(() => this.operations.delete(operation), () => this.operations.delete(operation));
    return operation;
  }
  readonly binding: string;
  readonly control: string;
  private scripts = new Map<string, string>();
  private loaded?: Promise<void>;
  private writes = Promise.resolve();
  private persisting = false;
  private dirty = false;
  private count = 0;
  private bytes = 0;
  private storageCount = 0;
  private storageBytes = 0;
  private windowStart = 0;
  private readonly storageKey: string;
  constructor(private io: CaptureIO, id: string) {
    this.binding = "__catcher_native_" + id.replace(/\W/g, "");
    this.control = this.binding + "_stop";
    this.storageKey = "catcher-native-scripts-" + id;
  }
  private source(origins: string[], allOrigins: boolean) {
    const config: NativeConfig = { binding: this.binding, control: this.control, origins, allOrigins,
      fileBytes: LIMITS.storageValue, bytes: LIMITS.nativeBytes, files: LIMITS.nativeFiles,
      storageEvents: LIMITS.queue, storageBytes: LIMITS.storageBytes };
    return `(${installNativeObserver.toString()})(${JSON.stringify(config)})\n//# sourceURL=catcher://native/observer`;
  }
  private persist() {
    this.dirty = true;
    if (this.persisting) return this.writes;
    this.persisting = true;
    this.writes = (async () => {
      try { while (this.dirty) {
        this.dirty = false;
        await chrome.storage.session.set({ [this.storageKey]: {
          scripts: Object.fromEntries(this.scripts), count: this.count, bytes: this.bytes,
          storageCount: this.storageCount, storageBytes: this.storageBytes, windowStart: this.windowStart,
        } });
      } } finally { this.persisting = false; }
    })();
    return this.writes;
  }
  install(target: string, worker: boolean, origins: string[], allOrigins = false) {
    return this.stopping ? Promise.resolve() : this.track(this.installOnce(target, worker, origins, allOrigins));
  }
  private async installOnce(target: string, worker: boolean, origins: string[], allOrigins: boolean) {
    this.loaded ??= chrome.storage.session.get(this.storageKey).then((data) => {
      const state = (data[this.storageKey] ?? {}) as { scripts?: Record<string, unknown>; count?: number; bytes?: number;
        storageCount?: number; storageBytes?: number; windowStart?: number };
      for (const [key, value] of Object.entries(state.scripts ?? {}))
        if (typeof value === "string") this.scripts.set(key, value);
      if (typeof state.count === "number" && Number.isSafeInteger(state.count) && state.count >= 0) this.count = state.count;
      if (typeof state.bytes === "number" && Number.isSafeInteger(state.bytes) && state.bytes >= 0) this.bytes = state.bytes;
      if (typeof state.storageCount === "number" && Number.isSafeInteger(state.storageCount) && state.storageCount >= 0) this.storageCount = state.storageCount;
      if (typeof state.storageBytes === "number" && Number.isSafeInteger(state.storageBytes) && state.storageBytes >= 0) this.storageBytes = state.storageBytes;
      if (typeof state.windowStart === "number" && Number.isSafeInteger(state.windowStart)) this.windowStart = state.windowStart;
    });
    await this.loaded;
    if (this.stopping) return;
    await this.io.send("Runtime.addBinding", { name: this.binding }, target);
    if (this.stopping) return;
    const source = this.source(origins, allOrigins);
    if (worker) await this.io.send("Runtime.evaluate", { expression: source, silent: true }, target);
    else {
      const previous = this.scripts.get(target);
      if (previous) await this.io.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: previous }, target).catch(() => {});
      const result = await this.io.send<Protocol.Page.AddScriptToEvaluateOnNewDocumentResponse>("Page.addScriptToEvaluateOnNewDocument", { source, runImmediately: true }, target);
      this.scripts.set(target, result.identifier);
      await this.persist();
    }
  }
  async receive(event: Protocol.Runtime.BindingCalledEvent, url: string, target: string) {
    if (event.name !== this.binding || !this.io.allows(url)) return;
    if (Date.now() - this.windowStart >= 1000) {
      this.windowStart = Date.now();
      this.count = this.bytes = this.storageCount = this.storageBytes = 0;
    }
    if (event.payload.length > Math.ceil(LIMITS.storageValue * 4 / 3) + 16_384) {
      await this.io.loss("native-message-size"); return;
    }
    let data: Record<string, unknown>;
    try { data = JSON.parse(event.payload); } catch { await this.io.loss("native-message-invalid"); return; }
    if (!data || typeof data !== "object") return;
    if (data.kind === "diagnostic") {
      if (typeof data.code === "string" && /^native-[a-z-]{1,60}$/.test(data.code)) await this.io.loss(data.code);
      return;
    }
    if (data.kind === "webrtc-data") {
      if (typeof data.channel !== "number" || !Number.isSafeInteger(data.channel) || data.channel < 1 ||
          typeof data.bytes !== "number" || !Number.isSafeInteger(data.bytes) || data.bytes < 0) { await this.io.loss("native-message-invalid"); return; }
      if (++this.storageCount > LIMITS.queue) { await this.io.loss("native-rtc-metadata-budget"); return; }
      await this.io.emit({ kind: "transport", transport: "webrtc-data", action: "sent", payload: "not-observed",
        connectionId: (target + ":" + event.executionContextId + ":" + data.channel).slice(0, 240),
        target: (target || "root").slice(0, 120), url: null, bytes: data.bytes });
      return;
    }
    if (data.kind === "storage") {
      if (!["localStorage", "sessionStorage"].includes(String(data.area)) ||
        !["setItem", "removeItem", "clear"].includes(String(data.method)) ||
        (data.method === "clear" ? data.key !== null : typeof data.key !== "string") ||
        (data.method === "setItem" ? typeof data.value !== "string" : data.value !== null) ||
        typeof data.sequence !== "number" || !Number.isSafeInteger(data.sequence) || data.sequence < 0) {
        await this.io.loss("native-message-invalid"); return;
      }
      const bytes = new TextEncoder().encode(JSON.stringify({
        format: "CATCHER_STORAGE_CHANGE_V1", url, area: data.area, method: data.method,
        key: data.key, value: data.value, contextId: event.executionContextId, targetSession: target || "root",
        at: Date.now(), sequence: data.sequence,
      }));
      if (bytes.length > LIMITS.storageValue) { await this.io.loss("native-storage-size"); return; }
      if (this.storageCount >= LIMITS.queue || this.storageBytes + bytes.length > LIMITS.storageBytes) {
        await this.io.loss("native-storage-budget"); return;
      }
      this.storageCount++; this.storageBytes += bytes.length;
      await this.persist();
      await this.io.save(url, "application/json", bytes, "storage", "",
        "Live " + data.area + "." + data.method + " call");
      return;
    }
    if (!["blob", "shader"].includes(String(data.kind)) || typeof data.data !== "string" ||
      typeof data.mime !== "string" || data.mime.length > 120 ||
      typeof data.sequence !== "number" || !Number.isSafeInteger(data.sequence) || data.sequence < 0) {
      await this.io.loss("native-message-invalid"); return;
    }
    let bytes: Uint8Array<ArrayBuffer> | null;
    try { bytes = decodeBody(data.data, data.kind === "blob", LIMITS.storageValue); }
    catch { bytes = null; }
    if (!bytes) { await this.io.loss("native-resource-size"); return; }
    if (this.count >= LIMITS.nativeFiles || this.bytes + bytes.length > LIMITS.nativeBytes) {
      await this.io.loss("native-resource-budget"); return;
    }
    this.count++; this.bytes += bytes.length;
    await this.persist();
    await this.io.save(url, data.mime, bytes, data.kind === "blob" ? "embedded-resource" : "shader",
      "native:" + target + ":" + event.executionContextId + ":" + data.sequence,
      JSON.stringify({ source: "native-hook", sequence: data.sequence,
        ...(data.kind === "shader" ? { language: data.language, shaderId: data.shaderId } : {}) }),
      data.kind === "blob" && typeof data.originalURL === "string" ? data.originalURL.slice(0, 8192) : undefined);
  }
  ensure(context: { id: number; target: string }, origins: string[], allOrigins: boolean) {
    return this.stopping ? Promise.resolve() : this.track(this.ensureOnce(context, origins, allOrigins));
  }
  private async ensureOnce(context: { id: number; target: string }, origins: string[], allOrigins: boolean) {
    // A newly created tab can navigate while addBinding/addScript is in flight.
    // Verify the actual new default world, without resetting an existing hook.
    await this.io.send("Runtime.addBinding", { name: this.binding, executionContextId: context.id }, context.target);
    if (this.stopping) return;
    const expression = `(() => { const control = Object.getOwnPropertyDescriptor(globalThis, ${JSON.stringify(this.control)})?.value;
      if (typeof control === "function") { control("ping"); return true; }
      ${this.source(origins, allOrigins)}\n
      return typeof Object.getOwnPropertyDescriptor(globalThis, ${JSON.stringify(this.control)})?.value === "function"; })()`;
    const result = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
      expression, contextId: context.id, silent: true, returnByValue: true,
    }, context.target);
    if (result.exceptionDetails || result.result.value !== true)
      throw Error(result.exceptionDetails?.text ?? "Native observer is not ready in this document");
  }
  async heartbeat(contexts: Array<{ id: number; target: string }>) {
    await Promise.allSettled(contexts.map((context) => this.io.send("Runtime.evaluate", {
      expression: `globalThis[${JSON.stringify(this.control)}]?.("ping")\n//# sourceURL=catcher://native/heartbeat`,
      contextId: context.id, silent: true,
    }, context.target)));
  }
  async stop(contexts: Array<{ id: number; target: string }>) {
    this.stopping = true;
    await Promise.allSettled([...this.operations]);
    // First remove preloads, then drain hooks. Accepted ensure/install calls
    // cannot recreate wrappers or register another preload after teardown.
    for (const [target, identifier] of this.scripts)
      await this.io.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, target).catch(() => {});
    const targets = new Set(["", ...contexts.map((c) => c.target), ...this.scripts.keys()]);
    for (const context of [...contexts, ...[...targets].map((target) => ({ target, id: undefined }))]) await this.io.send("Runtime.evaluate", {
      expression: `globalThis[${JSON.stringify(this.control)}]?.()`, ...(context.id === undefined ? {} : { contextId: context.id }),
      awaitPromise: true, silent: true,
    }, context.target).catch(() => {});
    for (const target of targets) await this.io.send("Runtime.removeBinding", { name: this.binding }, target).catch(() => {});
    await this.writes.catch(() => {});
    await chrome.storage.session.remove(this.storageKey);
    this.scripts.clear();
  }
}
