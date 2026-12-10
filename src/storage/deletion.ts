import { changeSession, deleteSessionPage, requestSessionDeletion, sessions } from "./database";

export const deletionAlarm = "catcher-session-deletion";
let running: Promise<void> | undefined;
let again = false;

/** Each wake does limited work; the durable alarm survives a closed popup/worker. */
export function resumeDeletions(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    const pending = (await sessions()).filter((s) => s.deleteRequested && !s.deletion?.error);
    if (!pending.length) { await chrome.alarms.clear(deletionAlarm); return; }
    await chrome.alarms.create(deletionAlarm, { periodInMinutes: .5 });
    const deadline = Date.now() + 4000;
    for (const s of pending) {
      try {
        do {
          if (await deleteSessionPage(s.id)) break;
        } while (Date.now() < deadline);
      } catch (error) {
        await changeSession(s.id, (current) => {
          current.deletion ??= { phase: "events", records: 0, files: 0 };
          current.deletion.error = String(error).slice(0, 300);
        }).catch(() => {});
      }
      if (Date.now() >= deadline) break;
    }
    const remaining = (await sessions()).some((s) => s.deleteRequested && !s.deletion?.error);
    if (remaining) again = true;
    else await chrome.alarms.clear(deletionAlarm);
  })().finally(() => {
    running = undefined;
    if (again) { again = false; setTimeout(() => { void resumeDeletions().catch(console.error); }, 0); }
  });
  return running;
}

export async function beginDeletion(id: string) {
  // Create the wake-up before persisting intent so a crash cannot strand it.
  await chrome.alarms.create(deletionAlarm, { periodInMinutes: .5 });
  await requestSessionDeletion(id);
  // Acknowledge as soon as the durable intent commits. The popup can close
  // promptly; the worker drains asynchronously and the alarm recovers crashes.
  setTimeout(() => { void resumeDeletions().catch(console.error); }, 0);
}
