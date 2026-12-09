import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { DebuggerCapture } from "../src/capture/debugger";
import type { CaptureIO } from "../src/capture/network";
import { database, finishSession, startSession } from "../src/storage/database";

test("simultaneous diagnostics from twenty tabs preserve every event without filling the IDB queue", async () => {
  const s = await startSession(901, "https://burst.test", false, true, "all-tabs");
  try {
    const captures = Array.from({ length: 20 }, (_, tab) => new DebuggerCapture({ ...s, tab: 901 + tab }));
    const operations = captures.flatMap((capture) => {
      const io = (capture as unknown as { io: CaptureIO }).io;
      return Array.from({ length: 40 }, (_, i) => io.emit({ kind: "diagnostic", outcome: "info", code: "fixture-" + i, count: 1 }));
    });
    const results = await Promise.allSettled(operations);
    assert.equal(results.filter((r) => r.status === "rejected").length, 0);
    const db = await database(), rows = await db.getAllFromIndex("events", "session", s.id);
    assert.equal(rows.length, 800);
    for (let tab = 901; tab < 921; tab++) assert.equal(rows.filter((r) => r.tab === tab).length, 40);
    assert.equal((await db.get("sessions", s.id))?.count, 800);
  } finally { await finishSession(s.id); }
});
