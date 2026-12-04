import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import type { CaptureIO } from "./network";

type ScriptLocation = { url: string; frame: string; sourceMapURL: string };

export class EventListeners {
  constructor(private io: CaptureIO) {}

  async capture(contextId: number, url: string, target: string,
    script: (id: string) => ScriptLocation | undefined, backendNodes?: Set<number>) {
    if (!this.io.allows(url)) return;
    const group = "catcher-listeners-" + crypto.randomUUID();
    const listeners: Array<Record<string, unknown>> = [];
    let complete = true, excluded = 0, bytes = 0;
    try {
      for (const expression of ["this", "this.document"]) {
        const object = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
          expression: expression + "\n//# sourceURL=catcher://runtime/listeners", contextId, objectGroup: group, silent: true, throwOnSideEffect: true,
        }, target);
        if (object.exceptionDetails || !object.result.objectId) { complete = false; continue; }
        const result = await this.io.send<Protocol.DOMDebugger.GetEventListenersResponse>("DOMDebugger.getEventListeners", {
          objectId: object.result.objectId, depth: -1, pierce: true,
        }, target);
        for (const listener of result.listeners) {
          const location = script(listener.scriptId);
          if (!location || !this.io.allows(location.url) ||
            listener.backendNodeId !== undefined && backendNodes && !backendNodes.has(listener.backendNodeId)) { excluded++; continue; }
          if (listeners.length >= LIMITS.listeners || bytes >= LIMITS.storageBytes / 2) { complete = false; break; }
          const handler = listener.originalHandler ?? listener.handler;
          const source = (handler?.description ?? "").slice(0, Math.min(65_536, Math.max(0, LIMITS.storageBytes / 2 - bytes)));
          bytes += source.length * 2;
          const sourceComplete = source.length === (handler?.description?.length ?? 0);
          if (!sourceComplete) complete = false;
          listeners.push({
            target: expression === "this" ? "window" : "document-subtree", backendNodeId: listener.backendNodeId ?? null,
            type: listener.type, useCapture: listener.useCapture, passive: listener.passive, once: listener.once,
            scriptId: listener.scriptId, line: listener.lineNumber, column: listener.columnNumber,
            ...location, source, sourceComplete,
          });
        }
      }
    } finally { await this.io.send("Runtime.releaseObjectGroup", { objectGroup: group }, target).catch(() => {}); }
    if (!complete) await this.io.loss("event-listeners-partial");
    await this.io.save(url, "application/json", new TextEncoder().encode(JSON.stringify({
      format: "CATCHER_EVENT_LISTENERS_V1", url, contextId, targetSession: target || "root", at: Date.now(), listeners, complete, excluded,
      locationUnits: "CDP scriptId/backendNodeId; zero-based line/column; IDs belong to this target session",
      scope: "Currently registered listeners in permitted default page contexts. Delegated listeners do not reveal every framework callback or unvisited UI behavior.",
    })), "listeners", "", "DOM event listener functions and script/node locations");
  }
}
