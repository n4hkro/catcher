import { identifier } from "../core/identifier";
import { defineContentScript } from "wxt/utils/define-content-script";
import { observeDocument } from "../capture/document";
import {
  LIMITS,
  type Sample,
  type Evidence,
  type Reply,
} from "../core/protocol";

export default defineContentScript({
  matches: [],
  registration: "runtime",
  runAt: "document_start",
  allFrames: true,
  main() {
    const state = globalThis as typeof globalThis & {
      __siteInventory?: boolean;
    };
    if (state.__siteInventory) return;
    state.__siteInventory = true;
    let recorder: ReturnType<typeof observeDocument> | undefined,
      session = "",
      sequence = 0,
      lost = 0,
      pending: Sample[] = [],
      task: Promise<void> | undefined,
      retryTimer: ReturnType<typeof setTimeout> | undefined;
    const producer = identifier();
    function flush(): Promise<void> {
      if (task) return task;
      clearTimeout(retryTimer); retryTimer = undefined;
      const batchSession = session;
      task = (async () => {
        while (pending.length && session === batchSession) {
          const items = pending.splice(0, LIMITS.batch),
            seq = sequence;
          let saved = false;
          for (let retry = 0; retry < 3 && !saved; retry++)
            try {
              const r: Reply = await chrome.runtime.sendMessage({
                type: "batch",
                session: batchSession,
                producer,
                sequence: seq,
                items,
              });
              saved = r?.ok === true;
              if (!saved) await new Promise((r) => setTimeout(r, 80 * (retry + 1)));
            } catch {
              await new Promise((r) => setTimeout(r, 80 * (retry + 1)));
            }
          if (session !== batchSession) return;
          if (!saved) {
            // Retry the same receipt after a lost acknowledgement; never count
            // a newer sequence as saved while silently discarding this batch.
            pending.unshift(...items);
            if (pending.length > LIMITS.queue) { lost += pending.length - LIMITS.queue; pending.length = LIMITS.queue; }
            retryTimer = setTimeout(() => { void flush(); }, 250);
            break;
          }
          sequence++;
        }
      })().finally(() => {
        task = undefined;
        if (pending.length && session !== batchSession) void flush();
      });
      return task;
    }
    function emit(event: Evidence) {
      if (pending.length >= LIMITS.queue) {
        lost++;
        return;
      }
      pending.push({ at: Date.now(), event });
      void flush();
    }
    async function begin() {
      const r: Reply<string | null> = await chrome.runtime.sendMessage({
        type: "hello",
      });
      if (r?.ok && r.value && session !== r.value) {
        recorder?.stop();
        clearTimeout(retryTimer); retryTimer = undefined;
        pending = [];
        session = r.value;
        sequence = 0;
        lost = 0;
        recorder = observeDocument(emit);
      }
    }
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (msg?.command === "probe") {
        reply({ url: location.href, origin: globalThis.origin });
        return;
      }
      if (msg?.command === "begin") {
        void begin().then(
          () => reply(true),
          () => reply(false),
        );
        return true;
      }
      if (msg?.session !== session) return;
      if (msg.command === "snapshot") {
        recorder?.snapshot();
        reply(true);
      }
      if (msg.command === "end") {
        recorder?.stop();
        recorder = undefined;
        void (async () => {
          await flush();
          if (pending.length) await flush();
          reply({ lost: lost + pending.length });
          pending = [];
          clearTimeout(retryTimer); retryTimer = undefined;
          lost = 0;
          session = "";
        })().catch(() => reply({ lost: 1 }));
        return true;
      }
    });
    void begin().catch(() => {});
  },
});
