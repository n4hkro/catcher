import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import { decodeBody, type CaptureIO } from "./network";

export interface NativeConfig {
  binding: string; control: string; origins: string[];
  fileBytes: number; bytes: number; files: number;
  leaseMilliseconds?: number;
}

/** Self-contained main-world observer, installed before page/worker startup.
 * Native calls run once with their original receiver/arguments/return/errors.
 * Only immutable Blob bytes and literal shader strings are retained.
 */
export function installNativeObserver(config: NativeConfig) {
  const root = globalThis as unknown as Record<string, unknown>;
  if (!config.origins.includes(location.origin)) return;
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
  let lease: ReturnType<typeof setTimeout> | undefined;
  function send(value: object) { try { binding!(stringify(setPrototype(value, null))); } catch { /* bridge detached */ } }
  function loss(code: string) {
    if (reported.has(code)) return;
    reported.add(code);
    send({ kind: "diagnostic", code });
  }
  function reserve(size: number) {
    if (!accepting) return false;
    if (size > config.fileBytes) { loss("native-resource-size"); return false; }
    if (files >= config.files || bytes + size > config.bytes) { loss("native-resource-budget"); return false; }
    files++; bytes += size;
    return true;
  }
  function patch(owner: object | undefined, name: string, observe: (args: unknown[], value: unknown) => void) {
    if (!owner) return;
    const d = descriptor(owner, name);
    if (!d || typeof d.value !== "function" || !d.configurable && !d.writable) return;
    const original = d.value;
    const wrapper = function(this: unknown, ...args: unknown[]) {
      const value = apply(original, this, args);
      if (accepting) try { observe(args, value); } catch { loss("native-observer-read-failed"); }
      return value;
    };
    try {
      define(wrapper, "name", { value: original.name, configurable: true });
      define(wrapper, "length", { value: original.length, configurable: true });
      define(owner, name, { ...d, value: wrapper });
      restore.push(() => { if (descriptor(owner, name)?.value === wrapper) define(owner, name, d); });
    } catch { loss("native-observer-install-failed"); }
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
  readonly binding: string;
  readonly control: string;
  private scripts = new Map<string, string>();
  private loaded?: Promise<void>;
  private writes = Promise.resolve();
  private count = 0;
  private bytes = 0;
  private readonly storageKey: string;
  constructor(private io: CaptureIO, id: string) {
    this.binding = "__catcher_native_" + id.replace(/\W/g, "");
    this.control = this.binding + "_stop";
    this.storageKey = "catcher-native-scripts-" + id;
  }
  private source(origins: string[]) {
    const config: NativeConfig = { binding: this.binding, control: this.control, origins,
      fileBytes: LIMITS.storageValue, bytes: LIMITS.nativeBytes, files: LIMITS.nativeFiles };
    return `(${installNativeObserver.toString()})(${JSON.stringify(config)})\n//# sourceURL=catcher://native/observer`;
  }
  private persist() {
    this.writes = this.writes.catch(() => {}).then(() => chrome.storage.session.set({ [this.storageKey]: {
      scripts: Object.fromEntries(this.scripts), count: this.count, bytes: this.bytes,
    } }));
    return this.writes;
  }
  async install(target: string, worker: boolean, origins: string[]) {
    this.loaded ??= chrome.storage.session.get(this.storageKey).then((data) => {
      const state = (data[this.storageKey] ?? {}) as { scripts?: Record<string, unknown>; count?: number; bytes?: number };
      for (const [key, value] of Object.entries(state.scripts ?? {}))
        if (typeof value === "string") this.scripts.set(key, value);
      if (typeof state.count === "number" && Number.isSafeInteger(state.count) && state.count >= 0) this.count = state.count;
      if (typeof state.bytes === "number" && Number.isSafeInteger(state.bytes) && state.bytes >= 0) this.bytes = state.bytes;
    });
    await this.loaded;
    await this.io.send("Runtime.addBinding", { name: this.binding }, target);
    const source = this.source(origins);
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
  async heartbeat(contexts: Array<{ id: number; target: string }>) {
    await Promise.allSettled(contexts.map((context) => this.io.send("Runtime.evaluate", {
      expression: `globalThis[${JSON.stringify(this.control)}]?.("ping")\n//# sourceURL=catcher://native/heartbeat`,
      contextId: context.id, silent: true,
    }, context.target)));
  }
  async stop(contexts: Array<{ id: number; target: string }>) {
    for (const context of contexts) await this.io.send("Runtime.evaluate", {
      expression: `globalThis[${JSON.stringify(this.control)}]?.()`, contextId: context.id,
      awaitPromise: true, silent: true,
    }, context.target).catch(() => {});
    for (const [target, identifier] of this.scripts)
      await this.io.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, target).catch(() => {});
    const targets = new Set(["", ...contexts.map((c) => c.target), ...this.scripts.keys()]);
    for (const target of targets) await this.io.send("Runtime.removeBinding", { name: this.binding }, target).catch(() => {});
    await this.writes.catch(() => {});
    await chrome.storage.session.remove(this.storageKey);
    this.scripts.clear();
  }
}
