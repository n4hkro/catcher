import { test } from "node:test";
import assert from "node:assert/strict";
import type { Protocol } from "devtools-protocol";
import type { CaptureIO } from "../src/capture/network";
import { DebuggerCapture } from "../src/capture/debugger";
import { finishSession, startSession } from "../src/storage/database";
import { allowedOrigin } from "../src/core/urls";
import { LIMITS, type Evidence } from "../src/core/protocol";
import "fake-indexeddb/auto";

const origin = "https://jobs.test";

type State = {
  tasks: Set<Promise<void>>;
  jobs: Array<{ code: string; run: () => Promise<void> }>;
  targets: Map<string, { url: string; initialized: boolean; type: "page" }>;
  contexts: Map<string, { url: string; frame: string; internal: boolean; default: boolean }>;
  network: { handle: () => void };
  io: CaptureIO;
};

function harness(capture: DebuggerCapture, send: (method: string, params?: object) => Promise<unknown>) {
  const saved: Array<{ url: string; mime: string; text: string; purpose: string }> = [];
  const events: Evidence[] = [];
  const losses: string[] = [];
  const io: CaptureIO = {
    allows: (url) => allowedOrigin([origin], url),
    send: async <T>(method: string, params?: object) => (await send(method, params)) as T,
    emit: async (event) => { events.push(event); },
    loss: async (code) => { losses.push(code); },
    save: async () => "test-hash",
  };
  Object.assign(capture as unknown as State, {
    attached: true,
    stopping: false,
    tasks: new Set<Promise<void>>(),
    jobs: [],
    targets: new Map([["", { url: origin + "/", initialized: true, type: "page" }]]),
    contexts: new Map([["\0" + 1, {
      url: origin + "/", frame: "main", internal: false, default: true,
    }]]),
    frameUrls: new Map([["main", origin + "/"]]),
    network: { handle() {} },
    io,
  });
  Object.defineProperty(capture, "send", {
    configurable: true,
    value: async <T>(method: string, params?: object) => (await send(method, params)) as T,
  });
  Object.defineProperty(capture, "save", {
    configurable: true,
    value: async (url: string, mime: string, bytes: Uint8Array, purpose: string) => {
      saved.push({ url, mime, text: new TextDecoder().decode(bytes), purpose });
      return "test-hash";
    },
  });
  return { state: capture as unknown as State, saved, events, losses };
}

async function idle(state: State) {
  while (state.jobs.length || state.tasks.size) {
    if (state.tasks.size) await Promise.allSettled([...state.tasks]);
    else await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function script(scriptId: string): Protocol.Debugger.ScriptParsedEvent {
  return {
    scriptId, url: origin + "/short-lived.js", startLine: 0, startColumn: 0,
    buildId: "fixture-build",
    endLine: 1, endColumn: 8, executionContextId: 1, hash: "fixture",
    executionContextAuxData: { isDefault: true }, isLiveEdit: false,
    sourceMapURL: "", hasSourceURL: false, isModule: false,
    length: 32, stackTrace: undefined, scriptLanguage: "JavaScript", embedderName: "",
  };
}

test("CDP saves short-lived scripts, stylesheets and storage updates from their live events", async () => {
  const session = await startSession(801, origin, false, true);
  const capture = new DebuggerCapture(session);
  const f = harness(capture, async (method) => {
    if (method === "CSS.getStyleSheetText") return { text: "short-lived { color: teal }" };
    if (method === "Debugger.getScriptSource") return { scriptSource: "window.shortLivedFixture = true;", bytecode: "" };
    throw Error("Unexpected CDP call: " + method);
  });
  try {
    capture.handle({ tabId: session.tab }, "CSS.styleSheetAdded", {
      header: { styleSheetId: "short-css", frameId: "main", sourceURL: origin + "/short-lived.css",
        origin: "regular", title: "", disabled: false, isInline: true, isMutable: true,
        isConstructed: false, loadingFailed: false, startLine: 0, endLine: 1,
        startColumn: 0, endColumn: 10 },
    } as Protocol.CSS.StyleSheetAddedEvent);
    capture.handle({ tabId: session.tab }, "Debugger.scriptParsed", script("short-js"));
    capture.handle({ tabId: session.tab }, "DOMStorage.domStorageItemUpdated", {
      storageId: { securityOrigin: origin, isLocalStorage: true },
      key: "fixture-key", oldValue: "before", newValue: "short-lived-storage-value",
    } as Protocol.DOMStorage.DomStorageItemUpdatedEvent);
    await idle(f.state);
    assert(f.saved.some((item) => item.purpose === "script" && item.text.includes("shortLivedFixture")));
    assert(f.saved.some((item) => item.purpose === "stylesheet" && item.text.includes("color: teal")));
    assert(f.saved.some((item) => item.purpose === "storage" && item.text.includes("short-lived-storage-value")));
    assert(f.events.some((event) => event.kind === "diagnostic" && event.code === "cdp-storage-change-recorded"));
  } finally {
    await finishSession(session.id);
  }
});

test("CDP preserves a bounded FIFO of script capture work and reports queue overflow", async () => {
  const session = await startSession(802, origin, false, true);
  const capture = new DebuggerCapture(session);
  let unblock!: () => void;
  const barrier = new Promise<void>((resolve) => { unblock = resolve; });
  const f = harness(capture, async (method) => {
    if (method !== "Debugger.getScriptSource") throw Error("Unexpected CDP call: " + method);
    await barrier;
    return { scriptSource: "window.queuedFixture = true;", bytecode: "" };
  });
  try {
    for (let index = 0; index < LIMITS.captureTasks * 16 + LIMITS.captureTasks + 8; index++)
      capture.handle({ tabId: session.tab }, "Debugger.scriptParsed", script("queue-" + index));
    assert(f.state.jobs.length <= LIMITS.captureTasks * 16);
    assert(f.losses.includes("cdp-script-queue-limit"));
    unblock();
    await idle(f.state);
    assert.equal(f.saved.length, LIMITS.captureTasks * 17);
  } finally {
    unblock();
    await finishSession(session.id);
  }
});

test("native bindings require the execution context origin even when a stale frame URL is allowed", async () => {
  const session = await startSession(803, origin, false, true);
  const capture = new DebuggerCapture(session);
  const f = harness(capture, async () => { throw Error("Unexpected CDP read"); });
  const native = (capture as unknown as { native: { binding: string; io: CaptureIO } }).native;
  Object.assign(native, { io: f.state.io });
  const writes: string[] = [];
  f.state.io.save = async (_url, _mime, bytes) => {
    writes.push(new TextDecoder().decode(bytes));
    return "a".repeat(64);
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true,
    value: { storage: { session: { set: async () => {} } } } });
  const event = { name: native.binding, executionContextId: 1,
    payload: JSON.stringify({ kind: "blob", mime: "text/plain", sequence: 1,
      data: Buffer.from("native-origin-fixture").toString("base64") }) };
  try {
    capture.handle({ tabId: session.tab }, "Runtime.bindingCalled", event);
    await idle(f.state);
    assert.deepEqual(writes, ["native-origin-fixture"], "The approved control must reach asset storage");
    for (const url of ["null", "://", "https://excluded.test"]) {
      f.state.contexts.get("\0" + 1)!.url = url;
      capture.handle({ tabId: session.tab }, "Runtime.bindingCalled", event);
      await idle(f.state);
      assert.equal(writes.length, 1, "Excluded context reached native asset storage: " + url);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "chrome", previous);
    else Reflect.deleteProperty(globalThis, "chrome");
    await finishSession(session.id);
  }
});

test("sourceURL labels cannot authorize scripts or stylesheets from excluded browser origins", async () => {
  const session = await startSession(804, origin, false, true);
  const capture = new DebuggerCapture(session);
  const reads: string[] = [];
  const f = harness(capture, async (method) => {
    reads.push(method);
    if (method === "CSS.getStyleSheetText") return { text: "body { --fixture: approved; }" };
    if (method === "Debugger.getScriptSource") return { scriptSource: "window.approvedFixture = true;" };
    throw Error("Unexpected CDP read: " + method);
  });
  const observeSources = () => {
    capture.handle({ tabId: session.tab }, "Debugger.scriptParsed", script("origin-script"));
    capture.handle({ tabId: session.tab }, "CSS.styleSheetAdded", {
      header: { styleSheetId: "origin-sheet", frameId: "main", sourceURL: origin + "/pretend.css" },
    });
    return idle(f.state);
  };
  try {
    await observeSources();
    assert.equal(f.saved.length, 2, "The approved context must retain both source types");
    assert.equal(reads.length, 2);
    for (const url of ["null", "://", "https://excluded.test"]) {
      f.state.contexts.get("\0" + 1)!.url = url;
      await observeSources();
      assert.equal(reads.length, 2, "Excluded context reached a source read: " + url);
      assert.equal(f.saved.length, 2, "Excluded context reached asset storage: " + url);
    }
    f.state.contexts.clear();
    await observeSources();
    assert.equal(reads.length, 2, "Unknown execution contexts must remain excluded");
  } finally {
    await finishSession(session.id);
  }
});
