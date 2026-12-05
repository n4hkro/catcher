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
let stopNetworkCapture: (() => void) | undefined;
let networkSession = "";
let networkOrigins = "";
let networkWakePending = false;
let lastNetworkWake = 0;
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
    matchOriginAsFallback: true,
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
type NavigatedFrame = {
  frameId: number;
  parentFrameId?: number;
  url: string;
};
function inheritedFrameUrl(url: string) {
  try {
    const u = new URL(url);
    return (
      (u.protocol === "about:" && ["blank", "srcdoc"].includes(u.pathname)) ||
      u.protocol === "blob:"
    );
  } catch {
    return false;
  }
}
function allowedFrame(
  frame: NavigatedFrame,
  byId: Map<number, NavigatedFrame>,
  origins: readonly string[],
  seen = new Set<number>(),
): boolean {
  if (allowedOrigin(origins, frame.url)) return true;
  if (!inheritedFrameUrl(frame.url) || seen.has(frame.frameId)) return false;
  seen.add(frame.frameId);
  if (frame.url.startsWith("blob:")) {
    try {
      return allowedOrigin(origins, new URL(frame.url).origin + "/");
    } catch {
      return false;
    }
  }
  const parent = byId.get(frame.parentFrameId ?? -1);
  return Boolean(parent && allowedFrame(parent, byId, origins, seen));
}
function browserFrames(s: Session) {
  // webNavigation.getAllFrames omits existing blob: documents in Chromium.
  // Probe the current isolated worlds and authorize their security origins.
  return chrome.scripting.executeScript({
    target: { tabId: s.tab, allFrames: true },
    func: () => ({ url: location.href, origin: globalThis.origin }),
  });
}
async function frames(s: Session, cmd: "begin" | "end" | "snapshot") {
  const list = await browserFrames(s);
  await Promise.all(
    list
      .filter((f) => f.result && allowedSenderFrame(s, f.result.url, f.result.origin))
      .map(async (f) => {
        try {
          if (cmd === "begin")
            await chrome.scripting.executeScript({
              target: { tabId: s.tab, documentIds: [f.documentId!] },
              files: ["content-scripts/capture.js"],
            });
          const r = await timed(
            chrome.tabs.sendMessage(
              s.tab,
              { command: cmd, session: s.id },
              { documentId: f.documentId },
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
async function mhtmlFramesAllowed(s: Session, tabUrl: string) {
  const list: NavigatedFrame[] = (await chrome.webNavigation.getAllFrames({ tabId: s.tab })) ?? [];
  for (const frame of await browserFrames(s))
    if (frame.result && !list.some((f) => f.frameId === frame.frameId))
      list.push({ frameId: frame.frameId, url: frame.result.url });
  const byId = new Map(list.map((f) => [f.frameId, f]));
  const report = async (frame: NavigatedFrame, detail: string) => {
    const at = Date.now();
    await writeBatch({
      session: s.id,
      producer: "inventory-mhtml",
      sequence: 0,
      items: [{ at, event: {
        kind: "diagnostic", code: "mhtml-frame-origin-unavailable", count: 1,
        detail,
        ...(endpoint(frame.url) ? { url: endpoint(frame.url) } : {}),
        frameId: String(frame.frameId), resourceType: "frame",
      } }],
    }, { source: "extension", frame: frame.frameId, document: "", page: endpoint(frame.url) }, false);
  };
  if (!list.some((f) => f.frameId === 0)) {
    await report({ frameId: 0, url: tabUrl }, "Main frame was not present in the navigation inventory");
    return false;
  }
  for (const frame of list) {
    if (!allowedFrame(frame, byId, s.origins)) {
      await report(frame, "Frame URL is outside the approved session origins");
      return false;
    }
    try {
      const result = await chrome.scripting.executeScript({
        target: { tabId: s.tab, frameIds: [frame.frameId] },
        // Window.origin reflects the document's security origin, including
        // inherited about: documents and opaque sandboxed HTTP documents.
        func: () => ({ href: location.href, origin: globalThis.origin }),
      });
      const observed = result[0]?.result;
      if (!observed || typeof observed.origin !== "string" ||
          typeof observed.href !== "string" ||
          !allowedSenderFrame(s, observed.href, observed.origin)) {
        await report(frame, "Frame browser origin is opaque, unavailable, or outside the approved session origins");
        return false;
      }
      if (frame.frameId === 0 && !allowedOrigin(s.origins, tabUrl)) {
        await report(frame, "Main frame navigated outside the approved session origin");
        return false;
      }
    } catch {
      // A foreign or opaque frame must never be copied into a page archive.
      await report(frame, "Frame could not be verified in its current document");
      return false;
    }
  }
  return true;
}
function attachSessionNetwork(s: Session) {
  const origins = [...new Set(s.origins.map(permissionPattern))].sort();
  const originKey = origins.join("\n");
  if (networkSession === s.id && networkOrigins === originKey) return;
  detachSessionNetwork();
  stopNetworkCapture = listenToNetwork(origins);
  networkSession = s.id;
  networkOrigins = originKey;
}
function detachSessionNetwork() {
  stopNetworkCapture?.();
  stopNetworkCapture = undefined;
  networkSession = "";
  networkOrigins = "";
}
function wakeNetworkWorker() {
  if (networkSession || networkWakePending || Date.now() - lastNetworkWake < 250) return;
  lastNetworkWake = Date.now();
  networkWakePending = true;
  void serial(async () => {
    const s = await active();
    if (s?.status === "active") attachSessionNetwork(s);
  }).catch(console.error).finally(() => { networkWakePending = false; });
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
  if (await mhtmlFramesAllowed(s, tab.url)) {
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
  detachSessionNetwork();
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
          attachSessionNetwork(s);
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
      attachSessionNetwork(changed);
      await frames(changed, "begin");
    });
  }
  const msg = v.parse(contentMessage, raw),
    s = await active();
  if (
    !s ||
    sender.tab?.id !== s.tab ||
    !sender.url ||
    !sender.origin ||
    !allowedSenderFrame(s, sender.url, sender.origin)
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
  // MV3 listeners must be installed synchronously to wake the worker. These
  // callbacks only restore an active session's narrowly filtered listeners.
  const wake = () => {
    wakeNetworkWorker();
    return undefined;
  };
  const allUrls = { urls: ["<all_urls>"] };
  chrome.webRequest.onBeforeRequest.addListener(wake, allUrls);
  chrome.webRequest.onBeforeSendHeaders.addListener(wake, allUrls);
  chrome.webRequest.onSendHeaders.addListener(wake, allUrls);
  chrome.webRequest.onHeadersReceived.addListener(wake, allUrls);
  chrome.webRequest.onResponseStarted.addListener(wake, allUrls);
  chrome.webRequest.onBeforeRedirect.addListener(wake, allUrls);
  chrome.webRequest.onCompleted.addListener(wake, allUrls);
  chrome.webRequest.onErrorOccurred.addListener(wake, allUrls);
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
        attachSessionNetwork(changed);
      }
    }).catch(console.error);
  });
  void serial(async () => {
    const s = await active();
    if (!s) return;
    if (
      s.status === "stopping" ||
      !(await chrome.permissions.contains({
        origins: [permissionPattern(s.origin)],
      }))
    ) {
      await end(s);
      return;
    }
    if (s.status !== "active") return;
    attachSessionNetwork(s);
    if (s.deepCapture) {
      deepCapture = new DebuggerCapture(s);
      try {
        await deepCapture.start();
      } catch {
        await loss(s.id, "cdp-recovery-unavailable");
      }
    }
  }).catch(console.error);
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
    s.status === "completed" ||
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
function allowedSenderFrame(s: Session, url: string, origin: string) {
  if (!origin || !allowedOrigin(s.origins, origin + "/")) return false;
  if (allowedOrigin(s.origins, url)) {
    try {
      return new URL(url).origin === new URL(origin + "/").origin;
    } catch {
      return false;
    }
  }
  try {
    const u = new URL(url);
    if (u.protocol === "about:" && ["blank", "srcdoc"].includes(u.pathname))
      return true;
    if (u.protocol === "blob:")
      return allowedOrigin(s.origins, u.origin + "/");
  } catch {
    /* Opaque and malformed sender URLs remain excluded. */
  }
  return false;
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

function listenToNetwork(origins: readonly string[]) {
  if (!origins.length) return () => {};
  const filter = { urls: [...new Set(origins)] };
  const events = chrome.webRequest;
  const onBeforeRequest = net("request");
  const onBeforeSendHeaders = net("request-headers");
  const onHeadersReceived = net("headers");
  const onResponseStarted = net("response");
  const onBeforeRedirect = net("redirect");
  const onCompleted = net("complete");
  const onErrorOccurred = net("error");

  const stop = () => {
    events.onBeforeRequest.removeListener(onBeforeRequest);
    events.onBeforeSendHeaders.removeListener(onBeforeSendHeaders);
    events.onHeadersReceived.removeListener(onHeadersReceived);
    events.onResponseStarted.removeListener(onResponseStarted);
    events.onBeforeRedirect.removeListener(onBeforeRedirect);
    events.onCompleted.removeListener(onCompleted);
    events.onErrorOccurred.removeListener(onErrorOccurred);
  };
  try {
    events.onBeforeRequest.addListener(onBeforeRequest, filter);
    events.onBeforeSendHeaders.addListener(onBeforeSendHeaders, filter, [
      "requestHeaders",
    ]);
    events.onHeadersReceived.addListener(onHeadersReceived, filter, [
      "responseHeaders",
    ]);
    events.onResponseStarted.addListener(onResponseStarted, filter);
    events.onBeforeRedirect.addListener(onBeforeRedirect, filter);
    events.onCompleted.addListener(onCompleted, filter);
    events.onErrorOccurred.addListener(onErrorOccurred, filter);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
