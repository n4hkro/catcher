import { test } from "node:test";
import assert from "node:assert/strict";
import type { Protocol } from "devtools-protocol";
import { frameAccessUrl, sameFrameDocument } from "../src/capture/frames";
import { scopedSnapshot } from "../src/capture/snapshot";
import { allowedOrigin } from "../src/core/urls";
import "fake-indexeddb/auto";
import { DebuggerCapture } from "../src/capture/debugger";
import { startSession, finishSession, records } from "../src/storage/database";

const origin = "https://allowed.test";
const allows = (url: string) => allowedOrigin([origin], url);

test("frame authorization uses browser security origins for inherited documents and rejects opaque or foreign frames", () => {
  for (const url of ["about:blank", "about:blank#anchor", "about:srcdoc", "blob:" + origin + "/fixture"]) {
    assert.equal(frameAccessUrl({ id: "child", url, securityOrigin: origin }, allows), origin + "/");
    for (const securityOrigin of [undefined, "", "://", "null", "https://foreign.test"]) {
      assert.equal(frameAccessUrl({ id: "child", url, securityOrigin }, allows), null, url + ": " + securityOrigin);
    }
  }
  assert.equal(frameAccessUrl({ id: "main", url: origin + "/page", securityOrigin: origin }, allows), origin + "/page");
  assert.equal(frameAccessUrl({ id: "unknown", url: origin + "/page" }, allows), null);
  for (const url of [origin + "/sandboxed", "https://foreign.test/frame", "data:text/html,private", "about:config", "blob:https://foreign.test/blob"]) {
    assert.equal(frameAccessUrl({ id: "child", url, securityOrigin: "://" }, allows), null);
    if (url !== origin + "/sandboxed") assert.equal(frameAccessUrl({ id: "child", url, securityOrigin: origin }, allows), null);
  }
  assert.equal(frameAccessUrl({ id: "sandboxed", url: origin + "/page", securityOrigin: "https://foreign.test" }, allows), null);
});

test("DOM filtering retains inherited frame strings and remaps references while removing opaque and navigated documents", () => {
  const strings: string[] = [];
  const str = (s: string) => { strings.push(s); return strings.length - 1; };
  const make = (url: string, id: string, text: string, children: number[]) => ({
    documentURL: str(url), frameId: str(id), title: str(text), baseURL: str(url),
    contentLanguage: str(""), encodingName: str(""), publicId: str(""), systemId: str(""),
    nodes: { nodeName: [str("IFRAME")], nodeValue: [str(text)],
      contentDocumentIndex: { index: children.map(() => 0), value: children } },
    layout: { nodeIndex: [], styles: [], bounds: [], text: [], stackingContexts: { index: [] } },
    textBoxes: { layoutIndex: [], bounds: [], start: [], length: [] },
  });
  const frames = new Map([
    ["main", { id: "main", url: origin + "/", securityOrigin: origin }],
    ["blank", { id: "blank", url: "about:blank", securityOrigin: origin }],
    ["srcdoc", { id: "srcdoc", url: "about:srcdoc", securityOrigin: origin }],
    ["opaque", { id: "opaque", url: "about:srcdoc", securityOrigin: "://" }],
    ["changed", { id: "changed", url: origin + "/old", securityOrigin: origin }],
  ]);
  const snapshot = { strings, documents: [
    make(origin + "/", "main", "parent", [1, 2, 3, 4]),
    make("about:blank", "blank", "inherited-blank", [2]),
    make("about:srcdoc", "srcdoc", "inherited-srcdoc", []),
    make("about:srcdoc", "opaque", "opaque-secret", []),
    make(origin + "/new", "changed", "navigated-secret", []),
    make("about:blank", "unknown", "unknown-secret", []),
  ] } as unknown as Protocol.DOMSnapshot.CaptureSnapshotResponse;
  const scoped = scopedSnapshot(snapshot, (url, id) => {
    const frame = frames.get(id);
    return Boolean(frame && sameFrameDocument(frame, url) && frameAccessUrl(frame, allows));
  });
  assert.equal(scoped.documents.length, 3);
  assert.deepEqual(scoped.documents[0]!.nodes.contentDocumentIndex?.value, [1, 2]);
  assert.deepEqual(scoped.documents[1]!.nodes.contentDocumentIndex?.value, [2]);
  const result = JSON.stringify(scoped);
  for (const expected of ["inherited-blank", "inherited-srcdoc"]) assert(result.includes(expected));
  for (const excluded of ["opaque-secret", "navigated-secret", "unknown-secret"]) assert(!result.includes(excluded));
  assert(sameFrameDocument(frames.get("main")!, origin + "/#anchor"));
});

test("a failed browser frame tree never falls through to an unverified MHTML or DOM capture", async () => {
  const session = await startSession(55, origin, false, true);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  const calls: string[] = [];
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: {
    storage: { session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    tabs: { get: async () => ({ url: origin + "/" }) },
    debugger: { attach: async () => {}, detach: async () => {},
      sendCommand: async (_source: unknown, method: string) => {
        calls.push(method);
        if (method === "Page.getFrameTree") throw Error("Frame tree was detached");
        if (method === "Page.addScriptToEvaluateOnNewDocument") return { identifier: "native-fixture" };
        return {};
      },
    },
  } });
  const capture = new DebuggerCapture(session);
  let stopped = false;
  try {
    await capture.start();
    await capture.checkpoint();
    await capture.stop();
    stopped = true;
    const finished = await finishSession(session.id);
    assert((finished.losses["cdp-frame-tree-unavailable"] ?? 0) >= 1);
    assert(!calls.includes("Page.captureSnapshot"));
    assert(!calls.includes("DOMSnapshot.captureSnapshot"));
    const diagnostics = [];
    for await (const row of records(session.id)) if (row.event.kind === "diagnostic") diagnostics.push(row.event);
    assert(diagnostics.some((e) => e.code === "cdp-frame-tree-unavailable" && e.detail === "Error: Frame tree was detached"));
  } finally {
    if (!stopped) await capture.stop();
    await finishSession(session.id);
    if (previous) Object.defineProperty(globalThis, "chrome", previous);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
