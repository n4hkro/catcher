import { defineBackground } from "wxt/utils/define-background";
import { DebuggerCapture } from "../capture/debugger";
import * as v from "valibot";
import {
  adminMessage,
  contentMessage,
  LIMITS,
  type Evidence,
  type Session,
  type SourceContext,
} from "../core/protocol";
import {
  allowedOrigin,
  brief,
  endpoint,
  permissionPattern,
  staticExtension,
  webOrigin,
} from "../core/urls";
import {
  active,
  changeSession,
  eraseSession,
  finishSession,
  loss,
  saveAsset,
  sessions,
  startSession,
  writeBatch,
  records,
} from "../storage/database";

const scriptId = "inventory-capture-v2";
let deepCapture: DebuggerCapture | undefined;
function timed<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Capture API vaxtında cavab vermədi.")),
      milliseconds,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
async function register(s: Session) {
  const spec: chrome.scripting.RegisteredContentScript = {
    id: scriptId,
    matches: [...new Set(s.origins.map(permissionPattern))],
    js: ["content-scripts/capture.js"],
    allFrames: true,
    runAt: "document_start",
    persistAcrossSessions: true,
  };
  if (
    (await chrome.scripting.getRegisteredContentScripts({ ids: [scriptId] }))
      .length
  )
    await chrome.scripting.updateContentScripts([spec]);
  else await chrome.scripting.registerContentScripts([spec]);
}
async function frames(s: Session, cmd: "begin" | "end" | "snapshot") {
  const list =
    (await chrome.webNavigation.getAllFrames({ tabId: s.tab })) ?? [];
  await Promise.all(
    list
      .filter((f) => allowedOrigin(s.origins, f.url))
      .map(async (f) => {
        try {
          if (cmd === "begin")
            await chrome.scripting.executeScript({
              target: { tabId: s.tab, frameIds: [f.frameId] },
              files: ["content-scripts/capture.js"],
            });
          const r = await timed(
            chrome.tabs.sendMessage(
              s.tab,
              { command: cmd, session: s.id },
              { frameId: f.frameId },
            ),
            8000,
          );
          if (r?.lost) await loss(s.id, "document-delivery", r.lost);
        } catch {
          await loss(s.id, "frame-unavailable");
        }
      }),
  );
}
async function capturePage(s: Session) {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(s.tab);
  } catch {
    await loss(s.id, "page-capture-tab-unavailable");
    return;
  }
  if (!tab.url || !allowedOrigin(s.origins, tab.url)) {
    await loss(s.id, "page-capture-origin-unavailable");
    return;
  }
  try {
    const archive = await timed(
      chrome.pageCapture.saveAsMHTML({ tabId: s.tab }),
      15_000,
    );
    if (!archive) {
      await loss(s.id, "mhtml-unavailable");
    } else if (archive.size > LIMITS.pageArchive) {
      await loss(s.id, "mhtml-size");
    } else {
      await saveAsset(
        s.id,
        tab.url,
        "multipart/related",
        new Uint8Array(await archive.arrayBuffer()),
        s.tab,
        "extension",
        LIMITS.pageArchive,
      );
    }
  } catch {
    await loss(s.id, "mhtml-error");
  }
  try {
    const active = await chrome.tabs.query({
      active: true,
      windowId: tab.windowId,
    });
    if (active[0]?.id !== s.tab) {
      await loss(s.id, "screenshot-tab-inactive");
      return;
    }
    const dataUrl = await timed(
      chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }),
      10_000,
    );
    const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (bytes.length > LIMITS.screenshot) {
      await loss(s.id, "screenshot-size");
      return;
    }
    await saveAsset(
      s.id,
      tab.url,
      "image/png",
      bytes,
      s.tab,
      "extension",
      LIMITS.screenshot,
    );
  } catch {
    await loss(s.id, "screenshot-error");
  }
}
const inFlight = new Set<Promise<void>>();
function observe(task: Promise<void>) {
  inFlight.add(task);
  void task.catch(console.error).finally(() => inFlight.delete(task));
}
let adminQueue = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const result = adminQueue.then(fn);
  adminQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}
async function end(s: Session) {
  await changeSession(s.id, (x) => {
    x.status = "stopping";
  });
  try {
    await frames(s, "end");
  } catch {
    await loss(s.id, "tab-unavailable");
  }
  if (deepCapture) {
    const capture = deepCapture;
    try {
      await capture.stop();
    } catch {
      await loss(s.id, "cdp-stop-error");
    }
    deepCapture = undefined;
  }
  await chrome.scripting
    .unregisterContentScripts({ ids: [scriptId] })
    .catch(() => {});
  await Promise.allSettled([...inFlight]);
  return finishSession(s.id);
}
async function handle(raw: unknown, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("Naməlum göndərən.");
  if (sender.url?.startsWith(chrome.runtime.getURL(""))) {
    const msg = v.parse(adminMessage, raw);
    if (msg.type === "state") {
      const s = await active(),
        observed = new Set<string>();
      if (s)
        for await (const row of records(s.id)) {
          const event = row.event;
          if (!("url" in event) || !event.url) continue;
          try {
            const url = new URL(event.url.origin);
            if (url.protocol === "wss:") url.protocol = "https:";
            if (url.protocol === "ws:") url.protocol = "http:";
            if (!s.origins.includes(url.origin))
              observed.add(webOrigin(url.href));
          } catch {
            /* non-HTTP resource */
          }
        }
      return {
        active: s,
        sessions: await sessions(),
        observedOrigins: [...observed].sort().slice(0, 48),
      };
    }
    if (msg.type === "asset-policy") {
      const s = await active();
      return s?.status === "active" &&
        s.staticContent &&
        msg.tab === s.tab &&
        s.origins.includes(msg.origin)
        ? s.id
        : null;
    }
    if (msg.type === "asset" || msg.type === "asset-loss") {
      const s = await active();
      if (
        !s ||
        s.status !== "active" ||
        s.id !== msg.session ||
        s.tab !== msg.tab ||
        !s.staticContent
      )
        return null;
      if (msg.type === "asset-loss") {
        await loss(s.id, msg.code);
        return;
      }
      if (
        !allowedOrigin(s.origins, msg.url) ||
        !staticExtension(msg.url, msg.mime)
      )
        throw Error("Resurs növü qəbul edilmir.");
      const bytes =
        msg.encoding === "base64"
          ? Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0))
          : new TextEncoder().encode(msg.data);
      if (bytes.length > LIMITS.asset) {
        await loss(s.id, "asset-size");
        return;
      }
      await saveAsset(s.id, msg.url, msg.mime, bytes, msg.tab);
      return;
    }
    return serial(async () => {
      if (msg.type === "start") {
        const t = await chrome.tabs.get(msg.tab);
        if (
          !t.url ||
          webOrigin(t.url) !== msg.origin ||
          !(await chrome.permissions.contains({
            origins: [permissionPattern(msg.origin)],
          }))
        )
          throw Error("Sayt icazəsi tələb olunur.");
        const s = await startSession(
          msg.tab,
          msg.origin,
          msg.staticContent,
          msg.deepCapture,
        );
        try {
          await register(s);
          if (s.deepCapture) {
            deepCapture = new DebuggerCapture(s);
            await deepCapture.start();
          }
          await frames(s, "begin");
        } catch (e) {
          await end(s);
          throw e;
        }
        return s;
      }
      if (msg.type === "delete") {
        await eraseSession(msg.session);
        return;
      }
      const s = await active();
      if (!s || msg.session !== s.id) throw Error("Aktiv sessiya tapılmadı.");
      if (msg.type === "stop") return end(s);
      if (msg.type === "snapshot") {
        await frames(s, "snapshot");
        if (deepCapture) await deepCapture.checkpoint();
        else await capturePage(s);
        return;
      }
      const origin = webOrigin(msg.origin);
      if (
        origin !== msg.origin ||
        !(await chrome.permissions.contains({
          origins: [permissionPattern(origin)],
        }))
      )
        throw Error("Origin icazəsi tələb olunur.");
      const changed = await changeSession(s.id, (x) => {
        if (!x.origins.includes(origin)) x.origins.push(origin);
      });
      await register(changed);
      deepCapture?.update(changed);
      await frames(changed, "begin");
    });
  }
  const msg = v.parse(contentMessage, raw),
    s = await active();
  if (
    !s ||
    sender.tab?.id !== s.tab ||
    !sender.url ||
    !allowedOrigin(s.origins, sender.url) ||
    !sender.origin ||
    !allowedOrigin(s.origins, sender.origin) ||
    new URL(sender.url).origin !== sender.origin
  )
    return msg.type === "hello"
      ? null
      : Promise.reject(Error("Sessiyadan kənar."));
  if (msg.type === "hello") return s.status === "active" ? s.id : null;
  if (msg.session !== s.id) throw Error("Sessiya dəyişib.");
  const context: SourceContext = {
    source: "document",
    frame: sender.frameId ?? 0,
    document: sender.documentId ?? msg.producer,
    page: endpoint(sender.url),
  };
  if ((await writeBatch(msg, context)) === "closed")
    throw Error("Sessiya bitib.");
}
export default defineBackground(() => {
  chrome.debugger.onEvent.addListener((source, method, params) =>
    deepCapture?.handle(source, method, params),
  );
  chrome.debugger.onDetach.addListener((source, reason) => {
    if (deepCapture && source.tabId !== undefined)
      observe(deepCapture.detached(source.tabId, reason));
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    void handle(msg, sender).then(
      (value) => reply({ ok: true, value }),
      (e) => reply({ ok: false, error: String(e.message ?? e) }),
    );
    return true;
  });
  chrome.tabs.onRemoved.addListener((tab) => {
    void serial(async () => {
      const s = await active();
      if (s?.tab === tab) await end(s);
    });
  });
  chrome.permissions.onRemoved.addListener(() => {
    void serial(async () => {
      const s = await active();
      if (!s) return;
      const origins: string[] = [];
      for (const origin of s.origins)
        if (
          await chrome.permissions.contains({
            origins: [permissionPattern(origin)],
          })
        )
          origins.push(origin);
      if (!origins.includes(s.origin)) {
        await end(s);
        return;
      }
      if (origins.length !== s.origins.length) {
        const changed = await changeSession(s.id, (x) => {
          x.origins = origins;
        });
        deepCapture?.update(changed);
        await register(changed);
      }
    }).catch(console.error);
  });
  void serial(async () => {
    const s = await active();
    if (s?.status === "stopping") await end(s);
    else if (s?.deepCapture && s.status === "active") {
      deepCapture = new DebuggerCapture(s);
      try {
        await deepCapture.start();
      } catch {
        await loss(s.id, "cdp-recovery-unavailable");
      }
    }
  });
  async function record(
    tab: number,
    frame: number,
    doc: string,
    url: string,
    at: number,
    source: SourceContext["source"],
    event: Evidence,
  ) {
    const s = await active();
    if (
      !s ||
      s.tab !== tab ||
      s.status !== "active" ||
      at < s.created ||
      !allowedOrigin(s.origins, url)
    )
      return;
    await writeBatch(
      { session: s.id, producer: source, sequence: 0, items: [{ at, event }] },
      {
        source,
        frame,
        document: doc,
        page: source === "webNavigation" ? endpoint(url) : null,
      },
      false,
    );
  }
  type Net = Pick<
    chrome.webRequest.WebRequestDetails,
    "url" | "tabId" | "requestId" | "timeStamp" | "method" | "type" | "frameId"
  > & { documentId?: string } & {
    statusCode?: number;
    fromCache?: boolean;
    redirectUrl?: string;
    error?: string;
    responseHeaders?: chrome.webRequest.HttpHeader[];
    requestHeaders?: chrome.webRequest.HttpHeader[];
  };
  function net(phase: Extract<Evidence, { kind: "network" }>["phase"]) {
    return (d: Net): undefined => {
      const url = endpoint(d.url);
      if (!url || d.tabId < 0) return;
      const h = d.responseHeaders ?? [],
        size = h.find((x) => x.name.toLowerCase() === "content-length")?.value;
      const event: Evidence = {
        kind: "network",
        phase,
        requestId: d.requestId,
        method: d.method,
        resourceType: d.type,
        url,
        status: d.statusCode ?? null,
        fromCache: d.fromCache ?? null,
        redirect: endpoint(d.redirectUrl),
        mime:
          h
            .find((x) => x.name.toLowerCase() === "content-type")
            ?.value?.split(";")[0]
            ?.slice(0, 120) ?? null,
        size: size && Number.isSafeInteger(Number(size)) ? Number(size) : null,
        error: d.error ? brief(d.error, 120) : null,
        headerNames: (d.requestHeaders ?? h)
          .slice(0, 48)
          .map((x) => brief(x.name, 80)),
      };
      observe(
        record(
          d.tabId,
          d.frameId,
          d.documentId ?? "",
          d.url,
          d.timeStamp,
          "webRequest",
          event,
        ),
      );
    };
  }
  const filter = { urls: ["<all_urls>"] };
  chrome.webRequest.onBeforeRequest.addListener(net("request"), filter);
  chrome.webRequest.onBeforeSendHeaders.addListener(
    net("request-headers"),
    filter,
    ["requestHeaders"],
  );
  chrome.webRequest.onHeadersReceived.addListener(net("headers"), filter, [
    "responseHeaders",
  ]);
  chrome.webRequest.onResponseStarted.addListener(net("response"), filter);
  chrome.webRequest.onBeforeRedirect.addListener(net("redirect"), filter);
  chrome.webRequest.onCompleted.addListener(net("complete"), filter);
  chrome.webRequest.onErrorOccurred.addListener(net("error"), filter);
  for (const [phase, source] of [
    ["committed", chrome.webNavigation.onCommitted],
    ["history", chrome.webNavigation.onHistoryStateUpdated],
    ["fragment", chrome.webNavigation.onReferenceFragmentUpdated],
  ] as const) {
    source.addListener((d) => {
      const url = endpoint(d.url);
      if (url)
        observe(
          record(
            d.tabId,
            d.frameId,
            d.documentId,
            d.url,
            d.timeStamp,
            "webNavigation",
            { kind: "navigation", phase, url, parentFrame: d.parentFrameId },
          ),
        );
    });
  }
});
