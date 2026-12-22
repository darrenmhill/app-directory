import assert from "node:assert/strict";
import { test } from "node:test";
import { addressKey } from "../client-ip";
import { LoginRateLimit } from "../login-rate-limit";
import { readJson } from "../read-json";
import { SlidingLimit } from "../sliding-limit";

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", ...headers },
    duplex: "half",
  } as RequestInit);

test("reads JSON within the limit", async () => {
  assert.deepEqual(await readJson(post('{"a":"é"}'), 100), { ok: true, body: { a: "é" } });
});

test("refuses a body over the limit, whether or not it declares its size", async () => {
  const big = JSON.stringify("x".repeat(200));
  const stream = new Blob([big]).stream();
  assert.deepEqual(await readJson(post(big, { "Content-Length": "202" }), 100), { ok: false, status: 413 });
  assert.deepEqual(await readJson(post(stream), 100), { ok: false, status: 413 });
});

test("refuses broken JSON and other content types", async () => {
  assert.deepEqual(await readJson(post("{"), 100), { ok: false, status: 400 });
  assert.deepEqual(await readJson(post("{}", { "Content-Type": "text/plain" }), 100), { ok: false, status: 415 });
});

test("counts an IPv6 network as one address", () => {
  assert.equal(addressKey("2001:db8:1:1::1"), addressKey("2001:db8:1:1:ffff:2:3:4"));
  assert.equal(addressKey("2001:DB8:1:1::1"), addressKey("2001:0db8:0001:0001::9"));
  assert.notEqual(addressKey("2001:db8:1:1::1"), addressKey("2001:db8:1:2::1"));
  assert.equal(addressKey("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(addressKey("1.2.3.4"), "1.2.3.4");
  assert.equal(addressKey("nonsense"), "unknown");
});

test("the limiters keep a bounded number of addresses", () => {
  const limit = new SlidingLimit(5, 1000);
  const logins = new LoginRateLimit();
  for (let i = 0; i < 12_000; i++) {
    limit.allow(`ip${i}`, 0);
    logins.recordFailure(`ip${i}`, 0);
  }
  assert.ok(limit.size <= 10_000, `${limit.size}`);
  assert.ok(logins.size <= 10_000, `${logins.size}`);
  limit.allow("later", 100_000);
  assert.equal(limit.size, 1);
});
