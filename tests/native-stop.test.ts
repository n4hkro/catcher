import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeObserver } from "../src/capture/native-observer";
import type { CaptureIO } from "../src/capture/network";

test("Stop fences an ensure awaiting binding and drains a late preload registration before removal", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: { storage: { session: {
    get: async () => ({}), set: async () => {}, remove: async () => {},
  } } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "chrome", original); else Reflect.deleteProperty(globalThis, "chrome"); });
  const calls: string[] = [];
  let release!: (value?: unknown) => void, started!: () => void;
  let arrived = new Promise<void>((resolve) => { started = resolve; });
  let blocked = "Runtime.addBinding";
  const io = { send: async (method: string, params: { expression?: string } = {}) => {
    calls.push(method + (params.expression?.includes('control("ping")') ? ":install" : ""));
    if (method === blocked) { started(); return new Promise((resolve) => { release = resolve; }); }
    return { result: { value: true } };
  } } as unknown as CaptureIO;
  const observer = new NativeObserver(io, "ensure-race");
  const ensure = observer.ensure({ id: 1, target: "" }, ["https://fixture.test"], false);
  await arrived;
  const stopped = observer.stop([{ id: 1, target: "" }]);
  release(); await Promise.all([ensure, stopped]);
  assert(!calls.includes("Runtime.evaluate:install"));
  const before = calls.length;
  await observer.ensure({ id: 2, target: "" }, [], false);
  await observer.install("", false, [], false);
  assert.equal(calls.length, before);

  calls.length = 0; blocked = "Page.addScriptToEvaluateOnNewDocument";
  arrived = new Promise<void>((resolve) => { started = resolve; });
  const preload = new NativeObserver(io, "preload-race");
  const installing = preload.install("", false, [], false);
  await arrived;
  const stopping = preload.stop([]);
  assert(!calls.includes("Runtime.removeBinding"), "teardown must await the accepted registration");
  release({ identifier: "late-script" });
  await Promise.all([installing, stopping]);
  assert(calls.indexOf("Page.removeScriptToEvaluateOnNewDocument") > calls.indexOf("Page.addScriptToEvaluateOnNewDocument"));
  assert(calls.indexOf("Runtime.removeBinding") > calls.indexOf("Page.removeScriptToEvaluateOnNewDocument"));
});
