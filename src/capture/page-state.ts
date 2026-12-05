import { LIMITS } from "../core/protocol";

export interface PageStateLimits {
  bytes: number;
  valueBytes: number;
  records: number;
  milliseconds: number;
}
type Encoded = null | boolean | number | string | Encoded[] | { [key: string]: Encoded };
export interface StoreSnapshot {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: Array<{ name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }>;
  count: number | null;
  records: Array<{ key: Encoded; value: Encoded; complete: boolean }>;
  complete: boolean;
  error?: string;
}
export interface DatabaseSnapshot {
  name: string;
  version: number;
  includesRecords: true;
  stores: StoreSnapshot[];
  error?: string;
}

// Serialized into an isolated world. All runtime helpers must stay inside this
// function: neither imported functions nor closure variables exist in that world.
export async function collectPageState(limits: PageStateLimits) {
  const result = {
    format: "CATCHER_PAGE_STATE_V1", url: location.href,
    localStorage: [] as Array<{ key: string; value: Encoded; complete: boolean }>,
    sessionStorage: [] as Array<{ key: string; value: Encoded; complete: boolean }>,
    databases: [] as DatabaseSnapshot[], errors: [] as string[],
    truncated: 0, records: 0, bytes: 0, complete: false, limits,
  };
  const deadline = Date.now() + limits.milliseconds;
  const encoder = new TextEncoder();
  const blobs: Array<{ blob: Blob; output: { [key: string]: Encoded };
    record?: StoreSnapshot["records"][number]; store?: StoreSnapshot }> = [];
  let nodes = 0, storesRead = 0;
  const valueOverhead = 64;
  // Every value needs room for its representation, including truncation markers.
  const available = () => nodes < 100_000 && result.bytes + valueOverhead <= limits.bytes && Date.now() < deadline;
  function truncated(reason: string): Encoded {
    result.truncated++;
    return { $type: "Truncated", reason };
  }
  function base64(bytes: Uint8Array) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192)
      text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  function serialize(value: unknown): Encoded {
    const seen = new Map<object, number>();
    const started = result.bytes;
    function spend(bytes: number) {
      if (!available() || result.bytes - started + bytes > limits.valueBytes ||
          result.bytes + bytes > limits.bytes) return false;
      result.bytes += bytes;
      return true;
    }
    function encode(value: unknown, depth = 0): Encoded {
      if (depth > 32 || ++nodes > 100_000 || !spend(valueOverhead)) return truncated("value-budget");
      if (value === null || typeof value === "boolean") return value;
      if (typeof value === "string") {
        if (value.length > limits.valueBytes || !spend(encoder.encode(JSON.stringify(value)).length))
          return truncated("string-size");
        return value;
      }
      if (typeof value === "number")
        return Number.isFinite(value) && !Object.is(value, -0)
          ? value : { $type: "Number", value: Object.is(value, -0) ? "-0" : String(value) };
      if (typeof value === "undefined") return { $type: "Undefined" };
      if (typeof value === "bigint") {
        const text = String(value);
        return spend(text.length) ? { $type: "BigInt", value: text } : truncated("bigint-size");
      }
      if (typeof value !== "object") return truncated("unsupported-" + typeof value);
      const previous = seen.get(value);
      if (previous !== undefined) return { $ref: previous };
      const id = seen.size;
      seen.set(value, id);
      if (value instanceof Date)
        return { $id: id, $type: "Date", value: Number.isNaN(+value) ? null : value.toISOString() };
      if (value instanceof RegExp)
        return { $id: id, $type: "RegExp", source: encode(value.source, depth + 1), flags: value.flags };
      if (value instanceof ArrayBuffer) {
        if (!spend(Math.ceil(value.byteLength / 3) * 4)) return truncated("binary-size");
        return { $id: id, $type: "ArrayBuffer", base64: base64(new Uint8Array(value)) };
      }
      if (ArrayBuffer.isView(value))
        return { $id: id, $type: value.constructor.name, byteOffset: value.byteOffset,
          byteLength: value.byteLength, buffer: encode(value.buffer, depth + 1) };
      if (value instanceof Blob) {
        if (!spend(Math.ceil(value.size / 3) * 4)) return truncated("blob-size");
        const output: { [key: string]: Encoded } = {
          $id: id, $type: "Blob", type: value.type, size: value.size, base64: null,
        };
        if (typeof File !== "undefined" && value instanceof File) {
          output.$type = "File"; output.name = encode(value.name, depth + 1);
          output.lastModified = value.lastModified;
        }
        blobs.push({ blob: value, output });
        return output;
      }
      if (value instanceof Map || value instanceof Set) {
        const entries: Encoded[] = [];
        for (const entry of value instanceof Map ? value.entries() : value.values()) {
          if (!available() || result.bytes - started + valueOverhead > limits.valueBytes) {
            entries.push(truncated("collection-budget")); break;
          }
          entries.push(value instanceof Map
            ? [encode(entry[0], depth + 1), encode(entry[1], depth + 1)]
            : encode(entry, depth + 1));
        }
        return { $id: id, $type: value instanceof Map ? "Map" : "Set", entries };
      }
      if (Array.isArray(value)) {
        const entries: Encoded[] = [];
        for (let i = 0; i < value.length; i++) {
          if (!available() || result.bytes - started + valueOverhead > limits.valueBytes) {
            entries.push(truncated("array-budget")); break;
          }
          // Holes still allocate output markers. Account for them just like
          // ordinary values so a sparse array cannot bypass the size limit.
          if (!(i in value) && (++nodes > 100_000 || !spend(valueOverhead))) {
            entries.push(truncated("array-budget")); break;
          }
          entries.push(i in value ? encode(value[i], depth + 1) : { $type: "Hole" });
        }
        return { $id: id, $type: "Array", length: value.length, entries };
      }
      if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
        return truncated("unsupported-" + (value.constructor?.name ?? "object"));
      const entries: Encoded[] = [];
      for (const key of Object.keys(value)) {
        if (!available() || result.bytes - started + valueOverhead > limits.valueBytes) {
          entries.push(truncated("object-budget")); break;
        }
        entries.push([encode(key, depth + 1), encode((value as Record<string, unknown>)[key], depth + 1)]);
      }
      return { $id: id, $type: "Object", entries };
    }
    return encode(value);
  }
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try {
      const store = window[kind];
      let read = 0;
      for (; read < Math.min(store.length, 1000) && available(); read++) {
        const key = store.key(read);
        if (key === null) continue;
        const before = result.truncated;
        if (typeof serialize(key) !== "string") break;
        const value = serialize(store.getItem(key));
        result[kind].push({ key, value, complete: before === result.truncated });
      }
      if (read < store.length) result.truncated++;
    } catch (error) { result.errors.push(kind + ": " + String(error)); }
  }
  try {
    const databases = await indexedDB.databases();
    if (databases.length > 32) result.truncated++;
    for (const info of databases.slice(0, 32)) {
      if (!available()) { result.truncated++; break; }
      if (typeof info.name !== "string") continue;
      const snapshot: DatabaseSnapshot = {
        name: info.name, version: info.version ?? 0, includesRecords: true, stores: [],
      };
      result.databases.push(snapshot);
      await new Promise<void>((resolve) => {
        // Abort upgrades so a concurrently deleted database is never recreated.
        const request = indexedDB.open(info.name!, info.version);
        let done = false;
        let opened: IDBDatabase | undefined, tx: IDBTransaction | undefined;
        function abort() { try { tx?.abort(); } catch { /* already finished */ } }
        function finish(error?: string) {
          if (done) return;
          done = true; clearTimeout(timer);
          if (error) snapshot.error = error;
          opened?.close(); resolve();
        }
        const timer = setTimeout(() => {
          abort(); finish("read-timeout");
        }, Math.max(1, Math.min(2000, deadline - Date.now())));
        request.onupgradeneeded = () => request.transaction!.abort();
        request.onerror = () => finish(String(request.error));
        request.onsuccess = () => {
          opened = request.result;
          if (done) { opened.close(); return; }
          opened.onversionchange = () => { abort(); finish("version-changed"); };
          try {
            snapshot.version = opened.version;
            const allNames = Array.from(opened.objectStoreNames);
            const names = allNames.slice(0, Math.max(0, 128 - storesRead));
            if (names.length < allNames.length) result.truncated++;
            storesRead += names.length;
            if (!names.length) { finish(); return; }
            // Queue counts and cursors synchronously. Awaiting blob reads here
            // would auto-commit the readonly transaction before the next cursor.
            tx = opened.transaction(names, "readonly");
            tx.oncomplete = () => finish();
            tx.onabort = () => finish(String(tx?.error ?? "transaction-aborted"));
            tx.onerror = () => {};
            for (const name of names) {
              const store = tx.objectStore(name), indexNames = Array.from(store.indexNames);
              if (indexNames.length > 64) result.truncated++;
              const output: StoreSnapshot = {
                name, keyPath: store.keyPath, autoIncrement: store.autoIncrement,
                indexes: indexNames.slice(0, 64).map((name) => {
                  const index = store.index(name);
                  return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
                }), count: null, records: [], complete: false,
              };
              const schemaBytes = encoder.encode(JSON.stringify(output)).length;
              if (result.bytes + schemaBytes > limits.bytes) { result.truncated++; continue; }
              snapshot.stores.push(output);
              result.bytes += schemaBytes;
              const count = store.count();
              count.onsuccess = () => { output.count = count.result; };
              const cursor = store.openCursor();
              let partial = indexNames.length > 64;
              cursor.onerror = () => { output.error = String(cursor.error); };
              cursor.onsuccess = () => {
                if (done) return;
                const row = cursor.result;
                if (!row) { output.complete = !partial; return; }
                if (!available() || result.records >= limits.records) { result.truncated++; return; }
                const before = result.truncated;
                const firstBlob = blobs.length;
                const key = serialize(row.key), value = serialize(row.value);
                const complete = before === result.truncated;
                partial ||= !complete;
                const record = { key, value, complete };
                for (const blob of blobs.slice(firstBlob)) { blob.record = record; blob.store = output; }
                output.records.push(record); result.records++;
                row.continue();
              };
            }
          } catch (error) { abort(); finish(String(error)); }
        };
      });
    }
  } catch (error) { result.errors.push("IndexedDB: " + String(error)); }
  // Blob bytes are read after all cursor transactions have finished.
  for (const { blob, output, record, store } of blobs) {
    function failed(error: string) {
      output.error = error; result.truncated++;
      if (record) record.complete = false;
      if (store) store.complete = false;
    }
    if (Date.now() >= deadline) { failed("blob-timeout"); continue; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const buffer = await Promise.race([
        blob.arrayBuffer(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("blob-timeout")), Math.max(1, deadline - Date.now()));
        }),
      ]);
      output.base64 = base64(new Uint8Array(buffer));
    } catch (error) { failed(String(error)); }
    finally { clearTimeout(timer); }
  }
  for (const db of result.databases)
    if (db.error) result.errors.push("IndexedDB " + db.name + ": " + db.error);
  result.complete = result.truncated === 0 && result.errors.length === 0 &&
    result.databases.every((db) => !db.error && db.stores.every((store) => store.complete));
  return result;
}

export const pageStateLimits: PageStateLimits = {
  bytes: LIMITS.storageBytes, valueBytes: LIMITS.storageValue,
  records: LIMITS.storageRecords, milliseconds: 6000,
};
export const storageExpression = `(${collectPageState.toString()})(${JSON.stringify(pageStateLimits)})`;
