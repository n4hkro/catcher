import { test } from "node:test";
import assert from "node:assert/strict";
import { NetworkCapture, type CaptureIO } from "../src/capture/network";
import type { Evidence } from "../src/core/protocol";

test("WebTransport metadata is recorded while payload remains explicitly unobserved", async () => {
  const events: Evidence[] = [];
  const io: CaptureIO = {
    allows: (url) => url.startsWith("https://transport.test/"), send: async <T>() => ({} as T),
    emit: async (event) => { events.push(event); }, loss: async () => {}, save: async () => null,
  };
  const capture = new NetworkCapture(io);
  capture.handle("Network.webTransportCreated", { transportId: "wt-1", url: "https://transport.test/live" }, "target-1");
  capture.handle("Network.webTransportConnectionEstablished", { transportId: "wt-1" }, "target-1");
  capture.handle("Network.webTransportClosed", { transportId: "wt-1" }, "target-1");
  await capture.stop();
  assert.deepEqual(events.map((event) => event.kind), ["transport", "transport", "transport"]);
  assert(events.every((event) => event.kind === "transport" && event.payload === "not-observed"));
  assert.equal(events[1]?.kind === "transport" ? events[1].action : null, "connected");
});
