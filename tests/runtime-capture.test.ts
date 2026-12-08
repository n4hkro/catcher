import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as v from "valibot";
import { ExtraHeaders } from "../src/capture/extra-headers";
import { evidenceSchema, type Evidence } from "../src/core/protocol";
import { installNativeObserver, type NativeConfig } from "../src/capture/native-observer";

test("ExtraInfo aligns early/late headers across cached, excluded and redirected hops and target IDs", () => {
  const events: Evidence[] = [];
  const capture = new ExtraHeaders((e) => { v.parse(evidenceSchema, e); events.push(e); },
    (url) => url.startsWith("https://allowed.test/"), () => assert.fail("unexpected limit"));
  const headers = (value: string) => [{ name: "x-hop", value }];
  // These belong to the next hop, not the cached response which has no extras.
  capture.extra("\0id", "request", headers("foreign-request"), null);
  capture.extra("\0id", "response", headers("foreign-response"), 302);
  capture.request("\0id", "cached", "https://allowed.test/cached");
  capture.response("\0id", false);
  capture.request("\0id", "", "");
  capture.response("\0id", true);
  capture.extra("\0id", "response", headers("final-response"), 304);
  capture.request("\0id", "final", "https://allowed.test/final");
  capture.response("\0id", true);
  capture.finish("\0id");
  capture.request("worker\0id", "worker", "https://allowed.test/worker");
  capture.response("worker\0id", true);
  capture.extra("worker\0id", "request", headers("worker-request"), null);
  capture.extra("worker\0id", "response", headers("worker-response"), 200);
  capture.finish("worker\0id");
  capture.extra("\0id", "request", headers("final-request"), null); // after loadingFinished
  const stored = events.filter((e) => e.kind === "http-headers");
  assert.equal(stored.length, 4);
  assert(stored.every((e) => e.requestId !== "cached" && !e.headers.some((h) => h.value.startsWith("foreign"))));
  assert.equal(stored.find((e) => e.requestId === "final" && e.phase === "response")?.status, 304);
  assert.equal(stored.find((e) => e.requestId === "final" && e.phase === "request")?.headers[0]?.value, "final-request");
  assert.equal(stored.find((e) => e.requestId === "worker" && e.phase === "request")?.headers[0]?.value, "worker-request");
  capture.clear();
});

test("ExtraInfo drops oversized aggregate buffers without shifting later headers onto earlier redirect hops", () => {
  const events: Evidence[] = [];
  let limits = 0;
  const capture = new ExtraHeaders((e) => events.push(e), () => true, () => limits++);
  const large = Array.from({ length: 128 }, (_, i) => ({ name: "header" + i, value: "a".repeat(8192) }));
  for (let i = 0; i < 4; i++) capture.extra("fill" + i, "request", large, null);
  capture.extra("main", "request", large, null);
  capture.extra("main", "request", [{ name: "x-correct-hop", value: "second" }], null);
  capture.request("main", "first", "https://allowed.test/first"); capture.response("main", true);
  capture.request("main", "second", "https://allowed.test/second"); capture.response("main", true);
  assert(limits > 0);
  assert.equal(events.length, 1);
  assert.equal((events[0] as Extract<Evidence, { kind: "http-headers" }>).requestId, "second");
  assert.equal(capture.clear(), 2);
  capture.extra("reused", "request", large, null);
  capture.request("reused", "reused", "https://allowed.test/reused"); capture.response("reused", true);
  assert.equal(events.length, 2, "clearing chains releases aggregate capacity");
  capture.clear();
});

test("ExtraInfo tolerates request failures observed without a request hop", () => {
  const events: Evidence[] = [];
  const capture = new ExtraHeaders((event) => events.push(event), () => true, () => assert.fail("unexpected limit"));
  capture.extra("worker\0in-flight", "request", [{ name: "x-observed", value: "orphan" }], null);
  assert.doesNotThrow(() => capture.finish("worker\0in-flight", true));
  assert.equal(events.length, 0, "Unmatched headers must not be assigned to another request");
  assert.equal(capture.clear(), 0);
});

test("completed unmatched ExtraInfo releases its aggregate buffer capacity", () => {
  const events: Evidence[] = [];
  let limits = 0;
  const capture = new ExtraHeaders((event) => events.push(event), () => true, () => limits++);
  const headers = Array.from({ length: 128 }, (_, i) => ({ name: "x-observed-" + i, value: "a".repeat(8192) }));
  for (let i = 0; i < 8; i++) {
    capture.extra("orphan-" + i, "response", headers, 200);
    capture.finish("orphan-" + i);
  }
  capture.request("later", "later", "https://allowed.test/later");
  capture.response("later", true);
  capture.extra("later", "request", headers, null);
  capture.extra("later", "response", [{ name: "x-response", value: "retained" }], 200);
  capture.finish("later");
  assert.equal(limits, 0, "Finished orphan headers must release their capacity");
  assert.equal(events.length, 2);
  assert(events.every((event) => event.kind === "http-headers" && event.requestId === "later"));
  assert.equal(capture.clear(), 0);
});

function nativeFixture(overrides: Partial<NativeConfig> = {}) {
  const messages: Array<Record<string, unknown>> = [];
  let urls = 0, shaderCalls = 0, getters = 0;
  class LocalURL {
    static createObjectURL(_blob: Blob) { return "blob:https://allowed.test/" + ++urls; }
    static revokeObjectURL(_url: string) {}
  }
  class GL {
    shaderSource(_shader: object, source: string) { shaderCalls++; if (source === "throw") throw Error("native-error"); }
  }
  class Device { createShaderModule(options: { code: string }) { return { code: options.code }; } }
  class Storage {
    entries = new Map<string, string>();
    setItem(key: unknown, value: unknown) { this.entries.set(String(key), String(value)); }
    removeItem(key: unknown) { this.entries.delete(String(key)); }
    clear() { this.entries.clear(); }
  }
  const localStorage = new Storage(), sessionStorage = new Storage(), storageNative = Storage.prototype.setItem;
  const native = LocalURL.createObjectURL, glNative = GL.prototype.shaderSource;
  const config: NativeConfig = { binding: "nativeBinding", control: "nativeStop", origins: ["https://allowed.test"],
    fileBytes: 1024, bytes: 4096, files: 8, ...overrides };
  const context = vm.createContext({ URL: LocalURL, Blob, TextEncoder, Uint8Array, setTimeout, clearTimeout, btoa,
    // tsx preserves function names using this helper in Function#toString.
    __name: (fn: Function, name: string) => Object.defineProperty(fn, "name", { value: name, configurable: true }),
    location: { origin: "https://allowed.test" }, WebGLRenderingContext: GL, GPUDevice: Device,
    Storage, localStorage, sessionStorage,
    nativeBinding: (text: string) => messages.push(JSON.parse(text)) });
  vm.runInContext(`(${installNativeObserver.toString()})(${JSON.stringify(config)})`, context);
  return { messages, LocalURL, GL, Device, native, glNative, context, Storage, localStorage, sessionStorage, storageNative,
    stats: () => ({ urls, shaderCalls, getters }),
    accessor: { get code() { getters++; return "getter-wgsl"; } },
    stop: () => vm.runInContext("nativeStop?.()", context) as Promise<void> };
}

test("Storage hooks retain transient primitive writes without repeating object coercion or changing native errors", async () => {
  const f = nativeFixture();
  let conversions = 0;
  try {
    f.localStorage.setItem("temporary", "before-remove");
    f.localStorage.removeItem("temporary");
    f.sessionStorage.setItem(7, false);
    f.sessionStorage.clear();
    const key = { toString() { conversions++; return "object-key"; } };
    f.localStorage.setItem(key, "object-value");
    assert.equal(conversions, 1, "Observer must not repeat native argument conversion");
    assert.equal(f.localStorage.entries.get("object-key"), "object-value");
    const count = f.messages.length;
    assert.throws(() => f.Storage.prototype.setItem.call(null, "bad", "value"));
    assert.equal(f.messages.length, count, "Failed native calls must not become successful observations");
    const changes = f.messages.filter((m) => m.kind === "storage");
    assert.deepEqual(changes.map((m) => [m.area, m.method, m.key, m.value]), [
      ["localStorage", "setItem", "temporary", "before-remove"],
      ["localStorage", "removeItem", "temporary", null],
      ["sessionStorage", "setItem", "7", "false"],
      ["sessionStorage", "clear", null, null],
    ]);
    assert(f.messages.some((m) => m.code === "native-storage-nonliteral"));
  } finally { await f.stop(); }
  assert.equal(f.Storage.prototype.setItem, f.storageNative);
});

test("Storage observers stop recording at their own event budget without blocking site writes", async () => {
  const f = nativeFixture({ storageEvents: 1 });
  try {
    for (let i = 0; i < 3; i++) f.localStorage.setItem("key-" + i, "value");
    assert.equal(f.localStorage.entries.size, 3);
    assert.equal(f.messages.filter((m) => m.kind === "storage").length, 1);
    assert.equal(f.messages.filter((m) => m.code === "native-storage-budget").length, 1);
  } finally { await f.stop(); }
});

test("native observer retains revoked Blob bytes, shader strings and return/errors; skips descriptor getters and restores hooks", async () => {
  const f = nativeFixture();
  vm.runInContext('globalThis.serializationCalls=0;Object.prototype.toJSON=function(){globalThis.serializationCalls++;return "unexpected-toJSON"}', f.context);
  const blob = new Blob([new Uint8Array([0, 255, 128, 9])], { type: "application/octet-stream" });
  const url = f.LocalURL.createObjectURL(blob);
  f.LocalURL.revokeObjectURL(url);
  f.LocalURL.createObjectURL(blob); // same Blob is read once
  const gl = new f.GL();
  assert.equal(gl.shaderSource({}, "void main(){/*glsl*/}"), undefined);
  assert.throws(() => gl.shaderSource({}, "throw"), /native-error/);
  const device = new f.Device();
  assert.deepEqual(device.createShaderModule({ code: "wgsl-source" }), { code: "wgsl-source" });
  assert.equal(device.createShaderModule(f.accessor).code, "getter-wgsl");
  await f.stop(); // waits for the read even after revoke and restores immediately
  assert.equal(f.LocalURL.createObjectURL, f.native);
  assert.equal(f.GL.prototype.shaderSource, f.glNative);
  assert.equal(f.stats().shaderCalls, 2);
  assert.equal(f.stats().getters, 1);
  assert.equal(vm.runInContext("serializationCalls", f.context), 0);
  const captured = f.messages.find((m) => m.kind === "blob")!;
  assert.equal(captured.data, "AP+ACQ==");
  assert.equal(captured.originalURL, url);
  assert.equal(f.messages.filter((m) => m.kind === "blob").length, 1);
  assert(f.messages.some((m) => m.kind === "shader" && m.data === "wgsl-source"));
  assert(f.messages.some((m) => m.kind === "shader" && m.data === "void main(){/*glsl*/}"));
  assert(!f.messages.some((m) => m.data === "throw" || m.data === "getter-wgsl"));
  assert(f.messages.some((m) => m.code === "native-shader-accessor"));
});

test("native observers expire their lease after debugger contact is lost", async () => {
  const f = nativeFixture({ leaseMilliseconds: 1 });
  assert.notEqual(f.LocalURL.createObjectURL, f.native);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(f.LocalURL.createObjectURL, f.native);
  assert.equal(f.GL.prototype.shaderSource, f.glNative);
  assert.equal(vm.runInContext("typeof nativeStop", f.context), "undefined");
});

test("native observer bounds buffers and preserves later site patches on teardown", async () => {
  const f = nativeFixture({ fileBytes: 3, bytes: 3, files: 1 });
  f.LocalURL.createObjectURL(new Blob(["large"]));
  f.LocalURL.createObjectURL(new Blob(["ok"]));
  f.LocalURL.createObjectURL(new Blob(["no"]));
  const later = (_blob: Blob) => "blob:site-patch";
  f.LocalURL.createObjectURL = later;
  await f.stop();
  assert.equal(f.LocalURL.createObjectURL, later);
  assert.equal(f.messages.filter((m) => m.kind === "blob").length, 1);
  assert(f.messages.some((m) => m.code === "native-resource-size"));
  assert(f.messages.some((m) => m.code === "native-resource-budget"));
  const excluded = nativeFixture({ origins: ["https://elsewhere.test"] });
  assert.equal(excluded.LocalURL.createObjectURL, excluded.native);
  assert.equal(excluded.messages.length, 0);
});
