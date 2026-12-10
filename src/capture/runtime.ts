import { onCLS, onINP, onLCP } from "web-vitals";
import type { Evidence } from "../core/protocol";
import { brief, endpoint } from "../core/urls";
type Sink = (e: Evidence) => void;
let sink: Sink | undefined,
  metricsStarted = false;
export function metrics(emit: Sink) {
  sink = emit;
  if (!metricsStarted) {
    metricsStarted = true;
    for (const listen of [onCLS, onINP, onLCP])
      listen(
        (m) =>
          sink?.({
            kind: "surface",
            area: "performance",
            node: null,
            url: null,
            meta: { metric: m.name, value: m.value, rating: m.rating },
          }),
        { reportAllChanges: true },
      );
  }
  return () => {
    if (sink === emit) sink = undefined;
  };
}
export async function browserState(emit: Sink) {
  function failure(code: string, error?: unknown) {
    emit({ kind: "diagnostic", code, count: 1, ...(error ? { detail: String(error).slice(0, 360) } : {}) });
  }
  try {
    for (const store of ["localStorage", "sessionStorage"] as const) {
      const keys = window[store];
      for (let i = 0; i < Math.min(keys.length, 100); i++)
        emit({
          kind: "surface",
          area: "storage",
          node: null,
          url: null,
          meta: { store, key: brief(keys.key(i)) },
        });
      if (keys.length > 100) failure("storage-key-budget");
    }
  } catch {
    failure("storage-unavailable");
  }
  await Promise.allSettled([
    (async () => {
      try {
        for (const db of (await indexedDB.databases()).slice(0, 100))
          emit({
            kind: "surface",
            area: "storage",
            node: null,
            url: null,
            meta: {
              store: "indexedDB",
              name: brief(db.name),
              version: db.version ?? null,
            },
          });
      } catch {
        failure("database-names-unavailable");
      }
    })(),
    (async () => {
      try {
        for (const c of (await caches.keys()).slice(0, 100))
          emit({
            kind: "surface",
            area: "storage",
            node: null,
            url: null,
            meta: { store: "CacheStorage", name: brief(c) },
          });
      } catch {
        failure("cache-names-unavailable");
      }
    })(),
    (async () => {
      try {
        for (const sw of (
          await navigator.serviceWorker.getRegistrations()
        ).slice(0, 100))
          emit({
            kind: "surface",
            area: "service-worker",
            node: null,
            url: endpoint(sw.active?.scriptURL),
            meta: {
              scope: endpoint(sw.scope)?.path ?? null,
              state: sw.active?.state ?? null,
            },
          });
      } catch (error) {
        failure("worker-metadata-unavailable", error);
      }
    })(),
  ]);
}
