import assert from "node:assert/strict";
import { test } from "node:test";
import { LoginRateLimit } from "../login-rate-limit";

const MIN = 60_000;

function failTimes(limit: LoginRateLimit, ip: string, times: number, now: number) {
  for (let i = 0; i < times; i++) limit.recordFailure(ip, now);
}

test("allows four failures, then locks for a minute on the fifth", () => {
  const limit = new LoginRateLimit();
  failTimes(limit, "a", 4, 0);
  assert.equal(limit.retryAfter("a", 0), 0);
  limit.recordFailure("a", 0);
  assert.equal(limit.retryAfter("a", 0), 60);
  assert.equal(limit.retryAfter("a", MIN), 0);
});

test("each further lockout doubles, up to 30 minutes", () => {
  const limit = new LoginRateLimit();
  let now = 0;
  const lockouts = [];
  for (let i = 0; i < 7; i++) {
    failTimes(limit, "a", 5, now);
    const wait = limit.retryAfter("a", now);
    lockouts.push(wait / 60);
    now += wait * 1000;
  }
  assert.deepEqual(lockouts, [1, 2, 4, 8, 16, 30, 30]);
});

test("addresses are separate, and a successful login clears one", () => {
  const limit = new LoginRateLimit();
  failTimes(limit, "a", 5, 0);
  assert.equal(limit.retryAfter("b", 0), 0);
  limit.clear("a");
  assert.equal(limit.retryAfter("a", 0), 0);
});

test("forgets an address after a day without failures", () => {
  const limit = new LoginRateLimit();
  failTimes(limit, "a", 5, 0);
  limit.recordFailure("b", 25 * 60 * MIN);
  assert.equal(limit.size, 1);
});
