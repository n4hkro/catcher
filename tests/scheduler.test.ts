import { test } from "node:test";
import assert from "node:assert/strict";
import { FairScheduler } from "../src/capture/scheduler";
test("global work admission rotates busy tabs and bounds pending operations", async () => {
  const q = new FairScheduler(1, 4), order: number[] = [];
  let release!: () => void;
  const first = q.run(1, () => new Promise<void>((resolve) => { release = resolve; }));
  await Promise.resolve();
  const pending = [q.run(1, async () => { order.push(1); }), q.run(1, async () => { order.push(1); }),
    q.run(2, async () => { order.push(2); }), q.run(2, async () => { order.push(2); })];
  await assert.rejects(q.run(3, async () => {}), /full/);
  release(); await first; await Promise.all(pending);
  assert.deepEqual(order, [1, 2, 1, 2]);
});
