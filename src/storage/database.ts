import { openDB, unwrap, wrap, type DBSchema, type IDBPDatabase } from "idb";
import { createSHA256 } from "hash-wasm";
import {
  LIMITS,
  STORAGE_VERSION,
  type Asset,
  type ArtifactPurpose,
  type Batch,
  type CapturePolicy,
  type Session,
  type SourceContext,
  type StoredSample,
} from "../core/protocol";
import { endpoint } from "../core/urls";
import { captureAllows, captureIncludesTab } from "../core/capture-scope";
import { withSessionLock } from "./session-lock";

interface InventoryDB extends DBSchema {
  config: { key: string; value: string };
  sessions: { key: string; value: Session };
  events: {
    key: number;
    value: StoredSample;
    indexes: { session: string; ordered: [string, number] };
  };
  receipts: {
    key: [string, string];
    value: { session: string; producer: string; sequence: number };
    indexes: { session: string };
  };
  assets: { key: [string, string]; value: Asset; indexes: { session: string } };
  chunks: { key: [string, number]; value: { owner: string; part: number; data: Uint8Array<ArrayBuffer> } };
  journal: { key: string; value: AssetIntent; indexes: { session: string } };
}
export interface AssetDetails {
  purpose: ArtifactPurpose;
  requestId?: string;
  label?: string;
  document?: string;
  originalUrl?: string;
  complete?: boolean;
}
export interface AssetIntent {
  id: string; session: string; url: string; mime: string; tab: number;
  source: SourceContext["source"]; details?: AssetDetails;
  created: number; bytes: number; chunks: number; state: "writing" | "interrupted";
}
let connection: Promise<IDBPDatabase<InventoryDB>> | undefined;
let lastFailure = 0;
export async function noteStorageFailure(error: unknown) {
  if (Date.now() - lastFailure < 1000) return;
  lastFailure = Date.now();
  if (typeof chrome !== "undefined") await chrome.storage.local.set({ "catcher-storage-failure": {
    at: lastFailure, code: error instanceof Error ? error.name : "StorageError",
    message: "Storage əməliyyatı tamamlanmadı: disk, yazı növbəsi və ya cavab vaxtı problemi. Sessiya qeydlərində boşluq ola bilər.",
  } }).catch(() => {}); // Disk-full may also prevent this independent status write; the caller still receives the error.
}
export function database() {
  return (connection ??= openDB<InventoryDB>("catcher-inventory-v2", STORAGE_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
      db.createObjectStore("config");
      db.createObjectStore("sessions", { keyPath: "id" });
      const ev = db.createObjectStore("events", {
        keyPath: "id",
        autoIncrement: true,
      });
      ev.createIndex("session", "session");
      ev.createIndex("ordered", ["session", "id"]);
      db.createObjectStore("receipts", {
        keyPath: ["session", "producer"],
      }).createIndex("session", "session");
      db.createObjectStore("assets", {
        keyPath: ["session", "hash"],
      }).createIndex("session", "session");
      }
      if (oldVersion < 2) {
        db.createObjectStore("chunks", { keyPath: ["owner", "part"] });
        db.createObjectStore("journal", { keyPath: "id" }).createIndex("session", "session");
      }
    },
    blocking() { void connection?.then((db) => db.close()); connection = undefined; },
    blocked() { void noteStorageFailure(new DOMException("Close older Catcher pages to complete the storage upgrade", "VersionError")); },
    terminated() {
      connection = undefined;
    },
  }).catch((error) => {
    connection = undefined;
    throw error;
  }).then((db) => {
    const native = unwrap(db), original = native.transaction.bind(native);
    let pending = 0;
    // A suspended or failed browser storage operation must not accumulate an
    // unlimited queue of dependent writes. Abort the whole atomic transaction;
    // receipts/counters never acknowledge it and committed journal chunks stay.
    native.transaction = ((...args: Parameters<IDBDatabase["transaction"]>) => {
      if (pending >= LIMITS.storageTasks) {
        const error = new DOMException("Storage transaction queue full", "QuotaExceededError");
        void noteStorageFailure(error); throw error;
      }
      const tx = original(...args);
      // A request can reject before callers reach `await tx.done`. Observe the
      // completion promise immediately; awaiting it still rejects normally.
      void wrap(tx).done.catch(() => {});
      pending++;
      const timer = setTimeout(() => {
        try { tx.abort(); } catch { /* already committed/aborted */ }
        void noteStorageFailure(new DOMException("IndexedDB transaction deadline", "TimeoutError"));
      }, 20_000);
      const settled = () => { clearTimeout(timer); pending--; };
      tx.addEventListener("complete", settled, { once: true });
      tx.addEventListener("abort", settled, { once: true });
      return tx;
    }) as IDBDatabase["transaction"];
    return db;
  }));
}
export async function active(): Promise<Session | undefined> {
  const db = await database();
  const tx = db.transaction(["config", "sessions"]);
  const id = await tx.objectStore("config").get("active");
  return id ? tx.objectStore("sessions").get(id) : undefined;
}
export async function sessions(): Promise<Session[]> {
  return (await (await database()).getAll("sessions")).sort(
    (a, b) => b.created - a.created,
  );
}
export async function startSession(
  tab: number,
  origin: string,
  staticContent: boolean,
  deepCapture = false,
  scope: Session["scope"] = "tab",
  policy?: CapturePolicy,
): Promise<Session> {
  const db = await database(),
    tx = db.transaction(["config", "sessions"], "readwrite");
  const conf = tx.objectStore("config");
  if (await conf.get("active")) throw Error("Aktiv sessiya artıq var.");
  const s: Session = {
    id: crypto.randomUUID(),
    tab,
    scope,
    ...(policy ? { policy } : {}),
    tabs: [],
    origin,
    origins: [origin],
    created: Date.now(),
    ended: null,
    status: "active",
    staticContent,
    deepCapture,
    count: 0,
    assetBytes: 0,
    assetCount: 0,
    pendingBytes: 0,
    losses: {},
  };
  await tx.objectStore("sessions").add(s);
  await conf.put(s.id, "active");
  await tx.done;
  return s;
}
export async function changeSession(id: string, update: (s: Session) => void) {
  const db = await database(),
    tx = db.transaction("sessions", "readwrite");
  const s = await tx.store.get(id);
  if (!s) throw Error("Sessiya tapılmadı.");
  update(s);
  await tx.store.put(s);
  await tx.done;
  return s;
}
function countLoss(s: Session, code: string, count = 1) {
  s.losses[code] = (s.losses[code] ?? 0) + count;
}
export async function loss(id: string, code: string, count = 1) {
  await changeSession(id, (s) => {
    if (s.status !== "completed") countLoss(s, code, count);
  });
}
export async function finishSession(id: string) {
  const db = await database(),
    tx = db.transaction(["config", "sessions"], "readwrite");
  const ss = tx.objectStore("sessions"),
    cfg = tx.objectStore("config"),
    s = await ss.get(id);
  if (!s) throw Error("Sessiya tapılmadı.");
  if (s.status !== "completed") {
    s.status = "completed";
    s.ended = Date.now();
    for (const tab of s.tabs ?? []) if (["starting", "waiting", "capturing"].includes(tab.status)) tab.status = "completed";
    await ss.put(s);
  }
  if ((await cfg.get("active")) === id) await cfg.delete("active");
  await tx.done;
  return s;
}
export async function writeBatch(
  batch: Batch,
  context: SourceContext,
  deduplicate = true,
): Promise<"saved" | "duplicate" | "closed"> {
  const db = await database(),
    tx = db.transaction(["sessions", "receipts", "events"], "readwrite");
  const ss = tx.objectStore("sessions"),
    receipts = tx.objectStore("receipts"),
    events = tx.objectStore("events");
  const s = await ss.get(batch.session);
  if (!s || s.status === "completed") return "closed";
  const key: [string, string] = [s.id, batch.producer];
  const previous = deduplicate ? await receipts.get(key) : undefined;
  if (previous && batch.sequence <= previous.sequence) return "duplicate";
  if (deduplicate && batch.sequence > (previous?.sequence ?? -1) + 1)
    countLoss(s, "batch-gap", batch.sequence - (previous?.sequence ?? -1) - 1);
  const writes: Promise<unknown>[] = [];
  for (const item of batch.items) {
    if (item.event.kind === "diagnostic") {
      const e = item.event;
      const outcome = e.outcome ?? (e.code === "cdp-worker-recovered" ? "recovered" : "loss");
      if (outcome === "loss" || outcome === "partial") countLoss(s, e.code, e.count);
      else { s.diagnostics ??= {}; s.diagnostics[e.code] = (s.diagnostics[e.code] ?? 0) + e.count; }
    }
    writes.push(events.add({ ...context, ...item, session: s.id }));
    s.count++;
  }
  await Promise.all(writes);
  if (deduplicate)
    await receipts.put({
      session: s.id,
      producer: batch.producer,
      sequence: batch.sequence,
    });
  await ss.put(s);
  await tx.done;
  return "saved";
}
export async function saveAsset(
  id: string,
  url: string,
  mime: string,
  bytes: Uint8Array<ArrayBuffer>,
  frameTab: number,
  source: SourceContext["source"] = "devtools",
  maxBytes: number = LIMITS.asset,
  details?: AssetDetails,
  guard: () => boolean = () => true,
) {
  if (bytes.length > maxBytes) { await loss(id, "asset-operation-size"); return null; }
  if (bytes.length > LIMITS.storageChunk) {
    const writer = await createAssetWriter(id, url, mime, frameTab, source, details, guard);
    if (!writer) return null;
    await writer.append(bytes);
    return writer.finish(details?.complete !== false);
  }
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
  const u = endpoint(url);
  if (!u) throw Error("Yanlış resurs URL-i.");
  const db = await database(),
    tx = db.transaction(["sessions", "assets", "events"], "readwrite");
  const ss = tx.objectStore("sessions"),
    files = tx.objectStore("assets"),
    s = await ss.get(id);
  if (
    !guard() || !s ||
    s.status === "completed" ||
    (s.status === "stopping" &&
      source !== "debugger" &&
      source !== "extension") ||
    !captureIncludesTab(s, frameTab) ||
    (source === "devtools" && !s.staticContent) ||
    (source === "debugger" && !s.deepCapture) ||
    !captureAllows(s, url)
  )
    return null;
  const exists = await files.getKey([id, hash]);
  let saved: string | null = null;
  {
    saved = hash;
    if (!exists) {
      await files.put({
        session: id,
        hash,
        bytes: bytes.length,
        mime,
        // Structured binary avoids a separate browser Blob-file commit for
        // every tiny live event. Legacy Blob rows remain readable.
        data: bytes.slice(),
        complete: details?.complete !== false,
        originalUrl: url, purpose: details?.purpose,
      });
      s.assetCount++;
      s.assetBytes += bytes.length;
    }
    await tx.objectStore("events").add({
      session: id,
      at: Date.now(),
      source,
      tab: frameTab,
      document: details?.document ?? "",
      frame: -1,
      page: null,
      event: {
        kind: "asset",
        url: u,
        hash,
        bytes: bytes.length,
        mime,
        complete: details?.complete !== false,
        observedBytes: bytes.length,
        ...(source === "debugger"
          ? {
              rawUrl: url,
              purpose: details?.purpose ?? "resource",
              requestId: details?.requestId,
              label: details?.label,
              ...(details?.originalUrl ? { originalUrl: details.originalUrl.slice(0, 8192) } : {}),
            }
          : {}),
      },
    });
    s.count++;
  }
  await ss.put(s);
  if (!guard()) { tx.abort(); await tx.done.catch(() => {}); return null; }
  await tx.done;
  return saved;
}
export async function* records(id: string) {
  const db = await database();
  let after = -1;
  for (;;) {
    const batch = await db.getAllFromIndex(
      "events",
      "ordered",
      IDBKeyRange.bound([id, after], [id, Number.MAX_SAFE_INTEGER], true),
      256,
    );
    if (!batch.length) return;
    for (const row of batch) yield row;
    after = batch[batch.length - 1]!.id!;
  }
}
export async function recordPage(id: string, after = -1, limit = 100) {
  return (await database()).getAllFromIndex("events", "ordered",
    IDBKeyRange.bound([id, after], [id, Number.MAX_SAFE_INTEGER], true), Math.min(256, Math.max(1, limit)));
}
export async function* assets(id: string) {
  const db = await database();
  let after = "";
  for (;;) {
    const page = await db.getAll("assets", IDBKeyRange.bound([id, after], [id, "\uffff"], true), 64);
    if (!page.length) return;
    for (const value of page) yield value;
    after = page.at(-1)!.hash;
  }
}
function accepts(s: Session | undefined, intent: Pick<AssetIntent, "tab" | "source" | "url">) {
  return !!s && s.status !== "completed" && captureIncludesTab(s, intent.tab) && captureAllows(s, intent.url) &&
    (intent.source !== "debugger" || s.deepCapture) && (intent.source !== "devtools" || s.staticContent) &&
    (s.status !== "stopping" || ["debugger", "extension"].includes(intent.source));
}

function sameIntent(current: AssetIntent | undefined, expected: AssetIntent) {
  return current?.session === expected.session && current.state === expected.state &&
    current.chunks === expected.chunks && current.bytes === expected.bytes;
}

/** Intent and every chunk commit share the metadata database. No cross-backend transaction. */
export async function createAssetWriter(session: string, url: string, mime: string, tab: number,
  source: SourceContext["source"] = "debugger", details?: AssetDetails, guard: () => boolean = () => true) {
  if (!endpoint(url)) throw Error("Yanlış resurs URL-i.");
  const db = await database();
  const intent: AssetIntent = { id: crypto.randomUUID(), session, url, mime, tab, source, details,
    created: Date.now(), bytes: 0, chunks: 0, state: "writing" };
  const tx = db.transaction(["sessions", "journal"], "readwrite");
  const current = await tx.objectStore("sessions").get(session);
  if (!guard() || !accepts(current, intent)) return null;
  await tx.objectStore("journal").put(intent);
  await tx.done;
  return writerFor(intent, guard);
}

async function writerFor(intent: AssetIntent, guard: () => boolean) {
  const digest = await createSHA256();
  let closed = false;
  let chain = Promise.resolve();
  return {
    id: intent.id,
    get bytes() { return intent.bytes; },
    append(bytes: Uint8Array<ArrayBuffer>) {
      if (closed) return Promise.reject(Error("Asset writer closed"));
      // Caller owns this buffer until the promise settles; at most one chunk is cloned by IDB.
      chain = chain.then(async () => {
        const db = await database();
        for (let offset = 0; offset < bytes.length; offset += LIMITS.storageChunk) {
          // Structured clone copies a view's whole backing buffer. Slice avoids
          // writing a full CDP response once for every 256 KiB view.
          const part = bytes.slice(offset, offset + LIMITS.storageChunk);
          const tx = db.transaction(["sessions", "journal", "chunks"], "readwrite");
          const current = await tx.objectStore("sessions").get(intent.session);
          const durable = await tx.objectStore("journal").get(intent.id);
          if (!sameIntent(durable, intent) || durable?.state !== "writing") {
            await tx.done; throw Error("Asset writer interrupted or recovered");
          }
          if (!guard() || !accepts(current, intent)) {
            await tx.done; throw Error("Capture closed or origin revoked during write");
          }
          const next = { ...intent, chunks: intent.chunks + 1, bytes: intent.bytes + part.length };
          await tx.objectStore("chunks").add({ owner: intent.id, part: intent.chunks, data: part });
          await tx.objectStore("journal").put(next);
          current!.pendingBytes = (current!.pendingBytes ?? 0) + part.length;
          await tx.objectStore("sessions").put(current!);
          if (!guard()) {
            tx.abort(); await tx.done.catch(() => {});
            throw Error("Capture closed or origin revoked during write");
          }
          await tx.done;
          digest.update(part);
          Object.assign(intent, next);
        }
      });
      return chain;
    },
    async finish(complete = true) {
      if (closed) throw Error("Asset writer closed");
      closed = true;
      await chain;
      if (!guard()) return null;
      return commitIntent(intent, digest.digest("hex"), complete, guard);
    },
  };
}

async function commitIntent(intent: AssetIntent, hash: string, complete: boolean, guard: () => boolean = () => true) {
  const db = await database();
  const tx = db.transaction(["sessions", "journal", "assets", "events", "chunks"], "readwrite");
  const store = tx.objectStore("sessions"), s = await store.get(intent.session);
  const durable = await tx.objectStore("journal").get(intent.id);
  // Recovery owns a frozen prefix. A late writer or second recovery may not
  // recreate its intent, count another observation, or delete adopted chunks.
  if (!sameIntent(durable, intent)) { await tx.done; return null; }
  if (!guard() || !accepts(s, intent)) { await tx.done; return null; }
  const files = tx.objectStore("assets");
  const exists = await files.get([intent.session, hash]);
  if (!exists) {
    await files.add({ session: intent.session, hash, mime: intent.mime, bytes: intent.bytes,
      chunkId: intent.id, chunks: intent.chunks, complete, originalUrl: intent.url, purpose: intent.details?.purpose });
    s!.assetCount++; s!.assetBytes += intent.bytes;
  } else if (exists.chunkId !== intent.id) {
    // Duplicate bytes need no second chunk set; the new observation still has its own completeness.
    await tx.objectStore("chunks").delete(IDBKeyRange.bound([intent.id, 0], [intent.id, Number.MAX_SAFE_INTEGER]));
  }
  await tx.objectStore("events").add({ session: intent.session, at: intent.created, source: intent.source,
    tab: intent.tab, frame: -1, document: intent.details?.document ?? "", page: null,
    event: { kind: "asset", url: endpoint(intent.url)!, rawUrl: intent.url, hash, bytes: intent.bytes,
      mime: intent.mime, purpose: intent.details?.purpose ?? "resource", requestId: intent.details?.requestId,
      label: intent.details?.label, originalUrl: intent.details?.originalUrl, complete, observedBytes: intent.bytes } });
  s!.count++;
  s!.pendingBytes = Math.max(0, (s!.pendingBytes ?? 0) - intent.bytes);
  if (!complete) countLoss(s!, "asset-interrupted");
  await store.put(s!);
  await tx.objectStore("journal").delete(intent.id);
  if (!guard()) { tx.abort(); await tx.done.catch(() => {}); return null; }
  await tx.done;
  return hash;
}

export async function* journals(session: string) {
  const db = await database();
  let after = "";
  for (;;) {
    const page = await db.getAll("journal", IDBKeyRange.lowerBound(after, true), 64);
    if (!page.length) return;
    for (const row of page) if (row.session === session) yield row;
    after = page.at(-1)!.id;
  }
}

/** Invoke once on worker startup, before producers resume. Abandoned bytes stay visible. */
export async function recoverWrites(session: string) {
  let recovered = 0;
  for await (const candidate of journals(session)) {
    const db = await database();
    const tx = db.transaction("journal", "readwrite");
    const intent = await tx.store.get(candidate.id);
    if (!intent) { await tx.done; continue; }
    // Claim the durable prefix before hashing. This transaction serializes with
    // append, fencing writers even when a stop deadline leaves promises alive.
    intent.state = "interrupted";
    await tx.store.put(intent);
    await tx.done;
    const digest = await createSHA256();
    for await (const bytes of assetChunks({ session, hash: "", bytes: intent.bytes, mime: intent.mime,
      chunkId: intent.id, chunks: intent.chunks })) digest.update(bytes);
    const hash = digest.digest("hex");
    if (await commitIntent(intent, hash, false)) recovered++;
  }
  return recovered;
}

export async function* assetChunks(asset: Asset): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (asset.data) {
    if (asset.data instanceof Uint8Array) { yield asset.data; return; }
    for (let offset = 0; offset < asset.data.size; offset += LIMITS.storageChunk)
      yield new Uint8Array(await asset.data.slice(offset, offset + LIMITS.storageChunk).arrayBuffer());
    return;
  }
  const db = await database();
  let bytes = 0;
  for (let part = 0; part < (asset.chunks ?? 0); part++) {
    const chunk = await db.get("chunks", [asset.chunkId!, part]);
    if (!chunk) throw Error("Missing durable asset chunk: " + asset.hash + ":" + part);
    bytes += chunk.data.length;
    yield chunk.data;
  }
  if (bytes !== asset.bytes) throw Error("Asset byte count mismatch: " + asset.hash);
}
export function assetStream(asset: Asset) {
  const iterator = assetChunks(asset);
  return new ReadableStream<Uint8Array>({
    async pull(c) { try { const r = await iterator.next(); if (r.done) c.close(); else c.enqueue(r.value); } catch (e) { c.error(e); } },
    async cancel() { await iterator.return(undefined); },
  });
}
export async function assetBlob(asset: Asset) {
  if (asset.data) return asset.data instanceof Blob ? asset.data : new Blob([asset.data], { type: asset.mime });
  const parts: BlobPart[] = [];
  for await (const chunk of assetChunks(asset)) parts.push(chunk);
  return new Blob(parts, { type: asset.mime });
}
export async function requestSessionDeletion(id: string) {
  return withSessionLock(id, "exclusive", async () => {
    const db = await database(), tx = db.transaction("sessions", "readwrite");
    const s = await tx.store.get(id);
    if (!s) { await tx.done; return; } // Retrying an acknowledged deletion is harmless.
    if (s.status !== "completed") throw Error("Yalnız bitmiş sessiya silinə bilər.");
    s.deleteRequested ??= Date.now();
    s.deletion ??= { phase: "events", records: 0, files: 0 };
    delete s.deletion.error;
    await tx.store.put(s); await tx.done;
  });
}

/** One bounded atomic page. Progress and removals commit together, including chunks. */
export async function deleteSessionPage(id: string): Promise<boolean> {
  return withSessionLock(id, "exclusive", () => deleteSessionPageUnlocked(id));
}

async function deleteSessionPageUnlocked(id: string): Promise<boolean> {
  const db = await database();
  const tx = db.transaction(["sessions", "config", "events", "receipts", "assets", "journal", "chunks"], "readwrite");
  const ss = tx.objectStore("sessions"), s = await ss.get(id);
  if (!s) { await tx.done; return true; }
  if (!s.deleteRequested || s.status !== "completed") throw Error("Sessiyanın silinməsi təsdiqlənməyib.");
  const progress = s.deletion ??= { phase: "events", records: 0, files: 0 };
  const table = progress.phase;
  let empty = false;
  if (table === "events" || table === "receipts") {
    const store = tx.objectStore(table);
    // Keys only: large DOM rows must not be cloned merely to delete them.
    const keys = await store.index("session").getAllKeys(id, 512);
    for (const key of keys) await store.delete(key);
    if (table === "events") progress.records += keys.length;
    empty = keys.length < 512;
  } else {
    const store = tx.objectStore(table), chunks = tx.objectStore("chunks");
    let cursor = await store.index("session").openCursor(id), budget = 128;
    while (cursor && budget > 0) {
      const value = cursor.value;
      const owner = "chunkId" in value ? value.chunkId : table === "journal" ? (value as AssetIntent).id : undefined;
      if (owner) {
        const keys = await chunks.getAllKeys(IDBKeyRange.bound([owner, 0], [owner, Number.MAX_SAFE_INTEGER]), budget);
        for (const key of keys) await chunks.delete(key);
        budget -= keys.length;
        // Keep the owner until its last chunk is gone, even after a worker crash.
        if (!budget) break;
      }
      await cursor.delete(); budget--;
      if (table === "assets") progress.files++;
      cursor = await cursor.continue();
    }
    empty = !cursor;
  }
  if (empty) {
    if (table === "journal") {
      await ss.delete(id);
      if (await tx.objectStore("config").get("active") === id) await tx.objectStore("config").delete("active");
      await tx.done; return true;
    }
    progress.phase = table === "events" ? "receipts" : table === "receipts" ? "assets" : "journal";
  }
  await ss.put(s); await tx.done;
  return false;
}

export async function eraseSession(id: string) {
  await requestSessionDeletion(id);
  while (!await deleteSessionPage(id)) { /* bounded, restartable pages */ }
}
