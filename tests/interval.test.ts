import assert from "node:assert/strict";
import { test } from "node:test";

import { recurringFor } from "../src/lib/payments/interval";

test("a year is billed yearly", () => {
  assert.deepEqual(recurringFor(365), { interval: "year", interval_count: 1 });
});

test("up to a year is billed in days", () => {
  assert.deepEqual(recurringFor(1), { interval: "day", interval_count: 1 });
  assert.deepEqual(recurringFor(30), { interval: "day", interval_count: 30 });
  assert.deepEqual(recurringFor(364), { interval: "day", interval_count: 364 });
});

test("other lengths cannot be billed", () => {
  assert.deepEqual([366, 730, 0].map(recurringFor), [null, null, null]);
});
