import test from "node:test";
import assert from "node:assert/strict";

import { batchByLength } from "../scripts/batch-args.mjs";

// Windows refuses a command line over 32,767 characters, which is what `npm test`
// ran into once test/ grew past ~550 files (#1004). These pin the splitting that
// keeps each spawn inside the limit.

test("batchByLength keeps every batch within the budget", () => {
  const items = Array.from({ length: 550 }, (_, i) => `test/file-${String(i).padStart(4, "0")}.test.ts`);
  const batches = batchByLength(items, 1000, 100);

  assert.ok(batches.length > 1, "a list past the budget is split");
  for (const batch of batches) {
    const length = batch.reduce((n, item) => n + item.length + 3, 100);
    assert.ok(length <= 1000, `batch of ${batch.length} costs ${length}, over the budget`);
  }
});

test("batchByLength keeps every item exactly once, in order", () => {
  const items = Array.from({ length: 97 }, (_, i) => `test/f${i}.test.ts`);

  assert.deepEqual(batchByLength(items, 200, 0).flat(), items);
  assert.deepEqual(batchByLength(items, 1_000_000, 0), [items], "a list that fits stays one spawn");
  assert.deepEqual(batchByLength([], 1000, 0), [], "nothing to run is no spawn at all");
});

test("batchByLength never drops an item that is longer than the budget", () => {
  const long = `test/${"x".repeat(300)}.test.ts`;
  const batches = batchByLength(["test/a.test.ts", long, "test/b.test.ts"], 100, 0);

  assert.deepEqual(batches.flat(), ["test/a.test.ts", long, "test/b.test.ts"]);
  assert.deepEqual(batches[1], [long], "it goes in a batch of its own rather than being skipped");
});
