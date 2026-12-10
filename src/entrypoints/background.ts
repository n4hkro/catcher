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
  brief,
  endpoint,
  permissionPattern,
  staticExtension,
  webOrigin,
} from "../core/urls";
import { captureAllows, captureIncludesTab, capturePatterns, forTab } from "../core/capture-scope";
import { policyStopReason } from "../core/capture-policy";
import {
  active,
  changeSession,
  finishSession,
  loss,
  saveAsset,
  sessions,
  startSession,
  writeBatch,
  records,
  recoverWrites,
  noteStorageFailure,
} from "../storage/database";
import { beginDeletion, deletionAlarm, resumeDeletions } from "../storage/deletion";

const scriptId = "inventory-capture-v2";
const captures = new Map<number, DebuggerCapture>();
const tabTasks = new Map<number, Promise<void>>();
const enrolledTabs = new Set<number>();
const knownTabs = new Set<number>();
const closedTabs = new Set<number>();
let liveSession: Session | undefined;
let recoveringTabs = false;
let stopNetworkCapture: (() => void) | undefined;
let networkSession = "";
let networkOrigins = "";
let networkWakePending = false;
let lastNetworkWake = 0;
let recoveryWindow = true, recoveryEvents = 0;
const recoveryStarted = Date.now();
const policyAlarm = "catcher-capture-policy";
let policyTimer: ReturnType<typeof setInterval> | undefined;
let policyCheck = false;
async function recordPolicyStop(s: Session, reason: NonNullable<Session["stopReason"]>) {
  await changeSession(s.id, (session) => { session.stopReason = reason; });
  await writeBatch({ session: s.id, producer: "capture-policy", sequence: 0, items: [{ at: Date.now(), event: {
    kind: "diagnostic", code: "capture-policy-stop", count: 1, outcome: "info",
    detail: `User threshold reached: ${reason}. Accepted work drains before completion; this is not a physical disk quota.`,
  } }] }, { source: "extension", tab: s.tab, frame: -1, document: "", page: null });
}
async function checkPolicy() {
  if (policyCheck) return;
  policyCheck = true;
  try {
    const s = await active();
    const reason = s && policyStopReason(s);
    if (!s || !reason) return;
    await serial(async () => {
      const current = await active();
      if (!current || current.id !== s.id || !policyStopReason(current)) return;
      await recordPolicyStop(s, reason);
      await end(current);
    });
  } finally { policyCheck = false; }
}
async function watchPolicy(s: Session) {
  clearInterval(policyTimer);
  await chrome.alarms.clear(policyAlarm);
  if (s.policy?.maxBytes == null && s.policy?.maxDurationMs == null) return;
  policyTimer = setInterval(() => { void checkPolicy().catch(noteStorageFailure); }, 1000);
  await chrome.alarms.create(policyAlarm, {
    when: Math.max(Date.now() + 1000, s.policy?.maxDurationMs == null ? Date.now() + 30_000 : s.created + s.policy.maxDurationMs),
    periodInMinutes: .5,
  });
}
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
    matches: capturePatterns(s),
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
  s: Session,
  seen = new Set<number>(),
): boolean {
  if (captureAllows(s, frame.url)) return true;
  if (!inheritedFrameUrl(frame.url) || seen.has(frame.frameId)) return false;
  seen.add(frame.frameId);
  if (frame.url.startsWith("blob:")) {
    try {
      return captureAllows(s, new URL(frame.url).origin + "/");
    } catch {
      return false;
    }
  }
  const parent = byId.get(frame.parentFrameId ?? -1);
  return Boolean(parent && allowedFrame(parent, byId, s, seen));
}
function browserFrames(s: Session) {
  // webNavigation.getAllFrames omits existing blob: documents in Chromium.
  // Probe the current isolated worlds and authorize their security origins.
  return timed(chrome.scripting.executeScript({
    target: { tabId: s.tab, allFrames: true },
    func: () => ({ url: location.href, origin: globalThis.origin }),
  }), 8000);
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
    }, { source: "extension", tab: s.tab, frame: frame.frameId, document: "", page: endpoint(frame.url) }, false);
  };
  if (!list.some((f) => f.frameId === 0)) {
    await report({ frameId: 0, url: tabUrl }, "Main frame was not present in the navigation inventory");
    return false;
  }
  for (const frame of list) {
    if (!allowedFrame(frame, byId, s)) {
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
      if (frame.frameId === 0 && !captureAllows(s, tabUrl)) {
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
  const origins = capturePatterns(s).sort();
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
  if (!tab.url || !captureAllows(s, tab.url)) {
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
async function tabState(s: Session, tab: chrome.tabs.Tab, status: NonNullable<Session["tabs"]>[number]["status"],
  action: Extract<Evidence, { kind: "tab" }>["action"], detail?: string) {
  if (tab.id === undefined) return;
  knownTabs.add(tab.id);
  const url = endpoint(tab.pendingUrl || tab.url);
  const at = Date.now();
  await changeSession(s.id, (x) => {
    x.tabs ??= [];
    let entry = x.tabs.find((t) => t.id === tab.id);
    if (!entry) {
      entry = { id: tab.id!, opened: at, origin: url?.origin ?? "", status };
      x.tabs.push(entry);
    }
    if (entry.closed && status !== "closed") return;
    entry.status = status;
    if (url) entry.origin = url.origin;
    if (tab.title) entry.title = brief(tab.title, 160);
    if (tab.windowId !== undefined) entry.window = tab.windowId;
    entry.error = detail;
    if (status === "closed") entry.closed = at;
  });
  await writeBatch({ session: s.id, producer: "tabs", sequence: 0, items: [{ at, event: {
    kind: "tab", action, tabId: tab.id, url,
    ...(tab.openerTabId !== undefined ? { openerTabId: tab.openerTabId } : {}),
    ...(detail ? { detail: detail.slice(0, 360) } : {}),
  } }] }, { source: "extension", tab: tab.id, frame: 0, document: "", page: url }, false);
}
function enrollTab(tab: chrome.tabs.Tab, recover = recoveringTabs): Promise<void> {
  const s = liveSession, id = tab.id;
  if (!s || s.status !== "active" || !captureIncludesTab(s, id) || closedTabs.has(id)) return Promise.resolve();
  const pending = tabTasks.get(id);
  if (pending) return pending;
  if (enrolledTabs.has(id)) return Promise.resolve();
  const url = tab.pendingUrl || tab.url || "about:blank";
  // Attach to new blank tabs before their first HTTP navigation. Browser and
  // extension pages cannot be debugged; a later web navigation retries them.
  if (!captureAllows(s, url) && url !== "about:blank") {
    if (url.startsWith(chrome.runtime.getURL(""))) return Promise.resolve();
    return tabState(s, tab, "unavailable", "unavailable", "Brauzerin daxili və ya qorunan səhifəsi izlənə bilmir.");
  }
  enrolledTabs.add(id);
  const scoped = forTab(s, id);
  const capture = s.deepCapture ? new DebuggerCapture(scoped) : undefined;
  if (capture) captures.set(id, capture);
  // Start attachment immediately, before IndexedDB writes, so a newly opened
  // tab can be observed as early as Chrome permits.
  const attachment = capture?.start(recover);
  const task = (async () => {
    try {
      await Promise.all([attachment, tabState(s, tab, "starting", "opened")]);
      if (closedTabs.has(id)) return;
      if (captureAllows(s, url)) await frames(scoped, "begin").catch(() => loss(s.id, "frame-unavailable"));
      const current = await chrome.tabs.get(id);
      const ready = !capture || await capture.readyDocument() > 0;
      const web = captureAllows(s, current.url ?? "");
      if (!closedTabs.has(id)) await tabState(s, current, !web ? "waiting" : ready ? "capturing" : "unavailable", "attached",
        web && !ready ? "Canlı sənəd izləyicisi hələ əlçatmazdır; şəbəkə müşahidəsi davam edir." : undefined);
    } catch (error) {
      if (!closedTabs.has(id)) {
        await tabState(s, tab, "unavailable", "unavailable", String(error).slice(0, 360));
        await loss(s.id, "tab-capture-unavailable");
      }
      if (capture?.connected) await capture.stop(false).catch(() => {});
      captures.delete(id);
      enrolledTabs.delete(id);
      if (s.scope !== "all-tabs" && !closedTabs.has(id)) throw error;
    }
  })();
  tabTasks.set(id, task);
  void task.finally(() => { if (tabTasks.get(id) === task) tabTasks.delete(id); }).catch(() => {});
  return task;
}
async function eachTab<T>(items: T[], action: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length) await action(items[next++]!);
  }));
}
async function beginSession(s: Session, recover = false) {
  liveSession = s;
  await watchPolicy(s);
  recoveringTabs = recover;
  try {
    attachSessionNetwork(s);
    await register(s);
    const tabs = s.scope === "all-tabs" ? await chrome.tabs.query({}) : [await chrome.tabs.get(s.tab)];
    await eachTab(tabs, (tab) => enrollTab(tab, recover));
    if (recover) for (const previous of s.tabs ?? []) {
      if (!previous.closed && !tabs.some((t) => t.id === previous.id))
        await tabState(s, { id: previous.id } as chrome.tabs.Tab, "closed", "closed", "Tab brauzer izləyicisi bərpa edilənədək bağlanıb.");
    }
  } finally { recoveringTabs = false; }
}
async function snapshotTabs(s: Session) {
  await Promise.allSettled([...tabTasks.values()]);
  await eachTab([...enrolledTabs].filter((id) => !closedTabs.has(id)), async (id) => {
    const scoped = forTab(s, id);
    await frames(scoped, "snapshot").catch(() => loss(s.id, "frame-unavailable"));
    const capture = captures.get(id);
    if (capture) await capture.checkpoint();
    else await capturePage(scoped);
  });
}
function closeTab(id: number) {
  const s = liveSession;
  if (!s || s.status !== "active" || !captureIncludesTab(s, id) || !knownTabs.has(id) && !enrolledTabs.has(id)) return;
  if (s.scope !== "all-tabs") { void serial(() => end(s)).catch(console.error); return; }
  closedTabs.add(id);
  const capture = captures.get(id);
  observe((async () => {
    if (capture) await capture.detached(id, "tab_closed");
    await tabTasks.get(id)?.catch(() => {});
    if (capture) await capture.stop(false).catch(() => loss(s.id, "cdp-stop-error"));
    captures.delete(id);
    enrolledTabs.delete(id);
    await tabState(s, { id } as chrome.tabs.Tab, "closed", "closed");
  })());
}
async function end(s: Session) {
  clearInterval(policyTimer);
  if (liveSession?.id === s.id) liveSession.status = "stopping";
  // Stop admission in every attached tab immediately, including tabs whose
  // content world no longer answers. Do not leave later tab groups recording.
  const drains = [...captures.values()].map((capture) => capture.stop().catch(() => loss(s.id, "cdp-stop-error")));
  await chrome.alarms.clear(policyAlarm);
  await changeSession(s.id, (x) => { x.status = "stopping"; });
  detachSessionNetwork();
  await chrome.scripting.unregisterContentScripts({ ids: [scriptId] }).catch(() => {});
  await timed(Promise.allSettled([...tabTasks.values()]), 20_000).catch(() => loss(s.id, "tab-stop-deadline"));
  // Drain lifecycle callbacks before stopping their individual debuggers.
  await timed(Promise.allSettled([...inFlight]), 20_000).catch(() => loss(s.id, "lifecycle-stop-deadline"));
  await eachTab([...enrolledTabs].filter((id) => !closedTabs.has(id)), async (id) => {
    await frames(forTab(s, id), "end").catch(() => loss(s.id, "tab-unavailable"));
  });
  await Promise.allSettled(drains);
  captures.clear();
  enrolledTabs.clear();
  knownTabs.clear();
  closedTabs.clear();
  liveSession = undefined;
  await timed(Promise.allSettled([...inFlight]), 20_000).catch(() => loss(s.id, "lifecycle-stop-deadline"));
  await recoverWrites(s.id);
  return finishSession(s.id);
}
async function handle(raw: unknown, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("Naməlum göndərən.");
  if (sender.url?.startsWith(chrome.runtime.getURL(""))) {
    const msg = v.parse(adminMessage, raw);
    if (msg.type === "state") {
      const s = await active(),
        observed = new Set<string>();
      if (s && s.scope !== "all-tabs" && msg.includeObservedOrigins)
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
        ...(msg.includeObservedOrigins ? { observedOrigins: [...observed].sort().slice(0, 48) } : {}),
      };
    }
    if (msg.type === "asset-policy") {
      const s = await active();
      return s?.status === "active" &&
        s.staticContent &&
        captureIncludesTab(s, msg.tab) &&
        captureAllows(s, msg.origin)
        ? s.id
        : null;
    }
    if (msg.type === "delete") {
      await beginDeletion(msg.session);
      return;
    }
    if (msg.type === "asset" || msg.type === "asset-loss") {
      const s = await active();
      if (
        !s ||
        s.status !== "active" ||
        s.id !== msg.session ||
        !captureIncludesTab(s, msg.tab) ||
        !s.staticContent
      )
        return null;
      if (msg.type === "asset-loss") {
        await loss(s.id, msg.code);
        return;
      }
      if (
        !captureAllows(s, msg.url) ||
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
            origins: capturePatterns({ scope: msg.scope, origins: [msg.origin] }),
          }))
        )
          throw Error("Sayt icazəsi tələb olunur.");
        const s = await startSession(
          msg.tab,
          msg.origin,
          msg.staticContent,
          msg.deepCapture,
          msg.scope,
          msg.policy,
        );
        try {
          await beginSession(s);
        } catch (e) {
          await end(s);
          throw e;
        }
        return (await active()) ?? s;
      }
      const s = msg.type === "stop" && liveSession ? liveSession : await active();
      if (!s || msg.session !== s.id) throw Error("Aktiv sessiya tapılmadı.");
      if (msg.type === "stop") return end(s);
      if (msg.type === "snapshot") {
        await snapshotTabs(s);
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
      liveSession = changed;
      for (const [tab, capture] of captures) capture.update(forTab(changed, tab));
      attachSessionNetwork(changed);
      await frames(changed, "begin");
    });
  }
  const msg = v.parse(contentMessage, raw),
    s = await active();
  if (
    !s ||
    !captureIncludesTab(s, sender.tab?.id) ||
    !sender.url ||
    !sender.origin ||
    !allowedSenderFrame(s, sender.url, sender.origin)
  )
    return msg.type === "hello"
      ? null
      : Promise.reject(Error("Sessiyadan kənar."));
  if (msg.type === "hello") {
    if (s.status === "active" && sender.tab) observe(enrollTab(sender.tab));
    return s.status === "active" ? s.id : null;
  }
  if (msg.session !== s.id) throw Error("Sessiya dəyişib.");
  const context: SourceContext = {
    source: "document",
    tab: sender.tab!.id,
    frame: sender.frameId ?? 0,
    document: sender.documentId ?? msg.producer,
    page: endpoint(sender.url),
  };
  if ((await writeBatch(msg, context)) === "closed")
    throw Error("Sessiya bitib.");
}
export default defineBackground(() => {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === policyAlarm) void checkPolicy().catch(noteStorageFailure);
    if (alarm.name === deletionAlarm) return resumeDeletions().catch(console.error);
  });
  void resumeDeletions().catch(console.error);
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
  chrome.debugger.onEvent.addListener((source, method, params) => {
    if (recoveryWindow && (source.tabId === undefined || !captures.get(source.tabId)?.connected)) recoveryEvents++;
    if (source.tabId !== undefined) captures.get(source.tabId)?.handle(source, method, params);
  });
  chrome.debugger.onDetach.addListener((source, reason) => {
    const id = source.tabId, s = liveSession;
    const capture = id === undefined ? undefined : captures.get(id);
    if (id !== undefined && capture && s?.status === "active") observe((async () => {
      await capture.detached(id, reason);
      if (!closedTabs.has(id)) await tabState(s, { id } as chrome.tabs.Tab, "unavailable", "unavailable", "Debugger ayrıldı: " + reason);
    })());
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    void handle(msg, sender).then(
      (value) => reply({ ok: true, value }),
      (e) => { if (/QuotaExceeded|UnknownError|AbortError/i.test(String(e.name))) void noteStorageFailure(e);
        reply({ ok: false, error: String(e.message ?? e) }); },
    );
    return true;
  });
  chrome.tabs.onCreated.addListener((tab) => { observe(enrollTab(tab)); });
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    const s = liveSession;
    if (change.url && s?.status === "active" && enrolledTabs.has(_id)) {
      const web = captureAllows(s, change.url);
      observe(tabState(s, tab, web ? "starting" : change.url === "about:blank" ? "waiting" : "unavailable", "navigated",
        !web && change.url !== "about:blank" ? "Brauzerin daxili və ya qorunan səhifəsi izlənə bilmir." : undefined));
    }
    if (change.url || change.status === "loading") observe(enrollTab(tab));
  });
  chrome.tabs.onRemoved.addListener(closeTab);
  chrome.tabs.onReplaced.addListener((added, removed) => {
    closeTab(removed);
    observe(chrome.tabs.get(added).then((tab) => enrollTab(tab)));
  });
  chrome.webNavigation.onBeforeNavigate.addListener((d) => {
    if (d.frameId !== 0 || liveSession?.status !== "active") return;
    observe(chrome.tabs.get(d.tabId).then((tab) => enrollTab({ ...tab, pendingUrl: d.url })));
  });
  chrome.webNavigation.onCompleted.addListener((d) => {
    const s = liveSession;
    if (d.frameId !== 0 || s?.status !== "active" || !captureIncludesTab(s, d.tabId) || !captureAllows(s, d.url)) return;
    observe((async () => {
      const tab = await chrome.tabs.get(d.tabId);
      await enrollTab(tab);
      if (s.status !== "active" || closedTabs.has(d.tabId)) return;
      const capture = captures.get(d.tabId);
      const ready = !s.deepCapture || Boolean(capture?.connected && await capture.readyDocument());
      await tabState(s, tab, ready ? "capturing" : "unavailable", "navigated", ready ? undefined : "Səhifənin dərin izləyicisi hazır deyil.");
      // A page may close before the user presses Snapshot/Stop. Save each
      // completed document, while continuous network/DOM observation continues.
      await captures.get(d.tabId)?.snapshot();
    })());
  });
  chrome.permissions.onRemoved.addListener(() => {
    // Fence already admitted asynchronous byte writes before queued admin work.
    for (const capture of captures.values()) capture.invalidatePermissions();
    void serial(async () => {
      const s = await active();
      if (!s) return;
      if (s.scope === "all-tabs") {
        if (!await chrome.permissions.contains({ origins: capturePatterns(s) })) await end(s);
        return;
      }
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
        liveSession = changed;
        for (const [tab, capture] of captures) capture.update(forTab(changed, tab));
        await register(changed);
        attachSessionNetwork(changed);
      }
    }).catch(console.error);
  });
  void serial(async () => {
    const s = await active();
    if (!s) { recoveryWindow = false; return; }
    await recoverWrites(s.id);
    const stopReason = policyStopReason((await active()) ?? s);
    if (stopReason) await recordPolicyStop(s, stopReason);
    if (
      s.status === "stopping" ||
      stopReason ||
      !(await chrome.permissions.contains({
        origins: capturePatterns(s),
      }))
    ) {
      await end(s);
      return;
    }
    if (s.status !== "active") return;
    await beginSession(s, true);
    recoveryWindow = false;
    await writeBatch({ session: s.id, producer: "worker-recovery", sequence: 0, items: [{ at: Date.now(), event: {
      kind: "diagnostic", code: "worker-observation-gap", count: Math.max(1, recoveryEvents), outcome: "partial",
      detail: `Worker restarted. Recovery took ${Date.now() - recoveryStarted} ms; ${recoveryEvents} CDP callbacks arrived before capture was ready. Earlier unobserved traffic cannot be reconstructed.`,
    } }] }, { source: "extension", tab: s.tab, frame: -1, document: "", page: null }, false);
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
    !captureIncludesTab(s, tab) ||
    s.status === "completed" ||
    at < s.created ||
    !captureAllows(s, url)
  )
    return;
  await writeBatch(
    { session: s.id, producer: source, sequence: 0, items: [{ at, event }] },
    {
      source,
      tab,
      frame,
      document: doc,
      page: source === "webNavigation" ? endpoint(url) : null,
    },
    false,
  );
}
function allowedSenderFrame(s: Session, url: string, origin: string) {
  if (!origin || !captureAllows(s, origin + "/")) return false;
  if (captureAllows(s, url)) {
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
      return captureAllows(s, u.origin + "/");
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
