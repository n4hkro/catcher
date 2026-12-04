import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  LIMITS,
  type Asset,
  type ArtifactPurpose,
  type Batch,
  type Session,
  type SourceContext,
  type StoredSample,
} from "../core/protocol";
import { allowedOrigin, endpoint } from "../core/urls";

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
}
let connection: Promise<IDBPDatabase<InventoryDB>> | undefined;
export function database() {
  return (connection ??= openDB<InventoryDB>("catcher-inventory-v2", 1, {
    upgrade(db) {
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
    },
    terminated() {
      connection = undefined;
    },
  }).catch((error) => {
    connection = undefined;
    throw error;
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
): Promise<Session> {
  const db = await database(),
    tx = db.transaction(["config", "sessions"], "readwrite");
  const conf = tx.objectStore("config");
  if (await conf.get("active")) throw Error("Aktiv sessiya artıq var.");
  const s: Session = {
    id: crypto.randomUUID(),
    tab,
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
  let lost = 0;
  for (const item of batch.items) {
    if (item.event.kind === "diagnostic")
      countLoss(s, item.event.code, item.event.count);
    if (s.count >= LIMITS.events) {
      lost++;
      continue;
    }
    await events.add({ ...context, ...item, session: s.id });
    s.count++;
  }
  if (lost) countLoss(s, "event-limit", lost);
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
  maxBytes = LIMITS.asset,
  details?: {
    purpose: ArtifactPurpose;
    requestId?: string;
    label?: string;
    document?: string;
    originalUrl?: string;
  },
) {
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
    !s ||
    s.status === "completed" ||
    (s.status === "stopping" &&
      source !== "debugger" &&
      source !== "extension") ||
    s.tab !== frameTab ||
    (source === "devtools" && !s.staticContent) ||
    (source === "debugger" && !s.deepCapture) ||
    !allowedOrigin(s.origins, url)
  )
    return null;
  const exists = await files.getKey([id, hash]);
  let saved: string | null = null;
  if (
    bytes.length > maxBytes ||
    s.count >= LIMITS.events ||
    (!exists &&
      (s.assetCount >= LIMITS.files ||
        s.assetBytes + bytes.length > LIMITS.totalAssets))
  ) {
    countLoss(s, "asset-budget");
  } else {
    saved = hash;
    if (!exists) {
      await files.put({
        session: id,
        hash,
        bytes: bytes.length,
        mime,
        data: new Blob([bytes], { type: mime }),
      });
      s.assetCount++;
      s.assetBytes += bytes.length;
    }
    await tx.objectStore("events").add({
      session: id,
      at: Date.now(),
      source,
      document: details?.document ?? "",
      frame: -1,
      page: null,
      event: {
        kind: "asset",
        url: u,
        hash,
        bytes: bytes.length,
        mime,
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
export async function* assets(id: string) {
  const db = await database(),
    keys = await db.getAllKeysFromIndex("assets", "session", id);
  for (const key of keys) {
    const value = await db.get("assets", key);
    if (value) yield value;
  }
}
export async function eraseSession(id: string) {
  const db = await database(),
    tx = db.transaction(
      ["sessions", "assets", "events", "receipts"],
      "readwrite",
    );
  const s = await tx.objectStore("sessions").get(id);
  if (!s || s.status !== "completed")
    throw Error("Yalnız bitmiş sessiya silinə bilər.");
  for (const table of ["assets", "events", "receipts"] as const) {
    let cursor = await tx.objectStore(table).index("session").openCursor(id);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
  }
  await tx.objectStore("sessions").delete(id);
  await tx.done;
}
