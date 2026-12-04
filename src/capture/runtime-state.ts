import type { Protocol } from "devtools-protocol";
import { LIMITS } from "../core/protocol";
import type { CaptureIO } from "./network";

type Remote = Protocol.Runtime.RemoteObject;
type Value = null | string | number | boolean | Record<string, unknown>;
type ObjectEntry = {
  id: number; type: string; className?: string; description?: string;
  properties: Array<{ name: string; value?: Value; getter?: boolean; setter?: boolean; symbol?: string }>;
  internal?: Array<{ name: string; value: Value }>;
  incomplete?: string;
};
const known = new Set([
  "__NEXT_DATA__", "__NUXT__", "__INITIAL_STATE__", "__PRELOADED_STATE__", "__APOLLO_STATE__",
  "__remixContext", "__STATE__", "__NEXT_REDUX_STORE__", "dataLayer", "env", "ENV", "CONFIG",
  "APP_CONFIG", "firebaseConfig", "runtimeConfig",
]);
const browserObjects = new Set(["window", "self", "globalThis", "top", "parent", "frames", "document", "location", "navigator", "console", "chrome", "performance", "customElements", "trustedTypes"]);

/** Inspect descriptors through CDP. No JSON.stringify of site objects, getters,
 * store.getState(), toJSON(), framework methods or proxy traps are invoked.
 * The graph is a snapshot of selected global/lexical roots, not a heap dump.
 */
export class RuntimeState {
  constructor(private io: CaptureIO) {}

  async capture(contextId: number, url: string, target = "", baselineContextId?: number) {
    if (!this.io.allows(url)) return;
    const group = "catcher-runtime-" + crypto.randomUUID();
    const roots: Array<{ name: string; scope: string; value: Value }> = [];
    const objects: ObjectEntry[] = [];
    const seen = new Map<string, number>();
    const representatives: string[] = [];
    const errors: string[] = [];
    const deadline = Date.now() + 5_000;
    let complete = true, properties = 0, bytes = 0, calls = 0, skippedAccessors = 0;
    const truncate = (reason: string): Value => { complete = false; return { $type: "Unavailable", reason }; };
    const bounded = (value: string, limit: number) => {
      const room = Math.max(0, Math.min(limit, LIMITS.storageBytes / 2 - bytes));
      const text = value.slice(0, room);
      if (text.length !== value.length) complete = false;
      bytes += text.length * 2;
      return text;
    };
    const evaluate = async (expression: string, id = contextId) => {
      calls++;
      const r = await this.io.send<Protocol.Runtime.EvaluateResponse>("Runtime.evaluate", {
        expression: expression + "\n//# sourceURL=catcher://runtime/read", contextId: id, objectGroup: group, silent: true,
        throwOnSideEffect: true, timeout: 1000,
      }, target);
      if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
      return r.result;
    };
    const descriptors = async (objectId: string) => {
      calls++;
      const r = await this.io.send<Protocol.Runtime.GetPropertiesResponse>("Runtime.getProperties", {
        objectId, ownProperties: true, generatePreview: false,
      }, target);
      if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
      return r;
    };
    const value = async (remote: Remote, depth: number): Promise<Value> => {
      if (remote.type === "undefined") return { $type: "Undefined" };
      if (remote.unserializableValue) return { $type: remote.type, value: bounded(remote.unserializableValue, 1024) };
      if (remote.type === "symbol") return { $type: "Symbol", description: bounded(remote.description ?? "", 1024) };
      if (remote.type === "string") {
        const text = String(remote.value ?? "");
        const captured = bounded(text, LIMITS.storageValue / 2);
        return text.length === captured.length ? captured : { $type: "TruncatedString", length: text.length, value: captured };
      }
      if (!remote.objectId) return remote.value ?? null;
      if (remote.type === "function") return { $type: "Function", description: bounded(remote.description ?? "", 4096) };
      if (["node", "window", "proxy", "weakmap", "weakset", "arraybuffer", "typedarray", "dataview", "webassemblymemory"].includes(remote.subtype ?? ""))
        return truncate("Uninspected " + remote.subtype + ": " + bounded(remote.description ?? "", 120));
      const previous = seen.get(remote.objectId);
      if (previous !== undefined) return { $ref: previous };
      // CDP can assign different remote handles to the same JavaScript object.
      // Strict identity comparisons preserve cycles and aliases without adding
      // properties to site objects or calling their methods.
      if (seen.size && Date.now() <= deadline) {
        calls++;
        const match = await this.io.send<Protocol.Runtime.CallFunctionOnResponse>("Runtime.callFunctionOn", {
          objectId: remote.objectId,
          functionDeclaration: "function(...values){for(let i=0;i<values.length;i++){if(values[i]===this)return i;}return -1;}\n//# sourceURL=catcher://runtime/identity\n",
          arguments: representatives.map((objectId) => ({ objectId })),
          returnByValue: true, silent: true, throwOnSideEffect: true,
        }, target);
        if (match.exceptionDetails) return truncate("Object identity comparison unavailable");
        if (!match.exceptionDetails && typeof match.result.value === "number" && match.result.value >= 0) {
          const id = match.result.value;
          seen.set(remote.objectId, id);
          return { $ref: id };
        }
      }
      if (depth > LIMITS.runtimeDepth || objects.length >= LIMITS.runtimeObjects || properties >= LIMITS.runtimeProperties ||
        Date.now() > deadline || bytes >= LIMITS.storageBytes / 2) return truncate("Runtime budget");
      // getProperties has no server-side page size. Do not request an enormous
      // array and only discard it afterwards.
      const length = /^Array\((\d+)\)$/.exec(remote.description ?? "");
      if (length && Number(length[1]) > Math.min(1024, LIMITS.runtimeProperties - properties))
        return truncate("Array length exceeds remaining property budget: " + length[1]);
      const entry: ObjectEntry = { id: objects.length, type: remote.subtype ?? remote.type,
        className: remote.className, description: bounded(remote.description ?? "", 240), properties: [] };
      seen.set(remote.objectId, entry.id);
      representatives.push(remote.objectId);
      objects.push(entry);
      try {
        const result = await descriptors(remote.objectId);
        for (const prop of result.result) {
          if (properties >= LIMITS.runtimeProperties || bytes >= LIMITS.storageBytes / 2 || Date.now() > deadline) {
            entry.incomplete = "Runtime budget"; complete = false; break;
          }
          if (prop.name === "__proto__") continue;
          properties++;
          const out: ObjectEntry["properties"][number] = { name: bounded(prop.name, 1024) };
          entry.properties.push(out);
          if (prop.symbol) out.symbol = bounded(prop.symbol.description ?? "", 240);
          if (prop.value) out.value = await value(prop.value, depth + 1);
          else { out.getter = !!prop.get; out.setter = !!prop.set; skippedAccessors++; }
        }
        for (const prop of result.internalProperties ?? []) {
          if (!["[[Entries]]", "[[PrimitiveValue]]", "[[PromiseState]]", "[[PromiseResult]]"].includes(prop.name) || !prop.value) continue;
          (entry.internal ??= []).push({ name: prop.name, value: await value(prop.value, depth + 1) });
        }
      } catch (error) { entry.incomplete = String(error).slice(0, 160); complete = false; }
      return { $ref: entry.id };
    };
    try {
      const global = await evaluate("this");
      if (!global.objectId) throw Error("No default global object");
      const baseline = new Set<string>();
      if (baselineContextId !== undefined) {
        const pristine = await evaluate("this", baselineContextId);
        if (pristine.objectId) for (const p of (await descriptors(pristine.objectId)).result) baseline.add(p.name);
      }
      const globals = (await descriptors(global.objectId)).result;
      const candidates = globals.filter((p) => !browserObjects.has(p.name) && (known.has(p.name) ||
        p.enumerable && !baseline.has(p.name) && !(p.value?.type === "function" && /\[native code\]/.test(p.value.description ?? ""))));
      candidates.sort((a, b) => Number(known.has(b.name)) - Number(known.has(a.name)));
      for (const prop of candidates.slice(0, 128)) {
        if (Date.now() > deadline || bytes >= LIMITS.storageBytes / 2) { complete = false; break; }
        roots.push({ name: bounded(prop.name, 1024), scope: "global", value: prop.value
          ? await value(prop.value, 0) : { $type: "Accessor", getter: !!prop.get, setter: !!prop.set } });
        if (!prop.value) skippedAccessors++;
      }
      if (candidates.length > 128) complete = false;
      const lexical = await this.io.send<Protocol.Runtime.GlobalLexicalScopeNamesResponse>("Runtime.globalLexicalScopeNames", { executionContextId: contextId }, target);
      calls++;
      for (const name of lexical.names.slice(0, 128)) {
        if (Date.now() > deadline || bytes >= LIMITS.storageBytes / 2) { complete = false; break; }
        if (!/^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(name)) continue;
        try { roots.push({ name: bounded(name, 1024), scope: "lexical", value: await value(await evaluate("(" + name + ")"), 0) }); }
        catch { roots.push({ name: bounded(name, 1024), scope: "lexical", value: truncate("Unavailable lexical binding") }); }
      }
      if (lexical.names.length > 128) complete = false;
    } catch (error) { errors.push(String(error).slice(0, 240)); complete = false; }
    finally { await this.io.send("Runtime.releaseObjectGroup", { objectGroup: group }, target).catch(() => {}); }
    if (!complete) await this.io.loss("runtime-state-partial");
    await this.io.save(url, "application/json", new TextEncoder().encode(JSON.stringify({
      format: "CATCHER_RUNTIME_STATE_V1", url, contextId, targetSession: target || "root", at: Date.now(),
      roots, objects, properties, calls, skippedAccessors, complete, errors,
      scope: "Own application globals and global lexical bindings; descriptors only. Accessors, proxies, binary views, closures and module lexical environments are not evaluated.",
    })), "runtime", "", "JavaScript application globals and lexical state; descriptor graph");
  }
}
