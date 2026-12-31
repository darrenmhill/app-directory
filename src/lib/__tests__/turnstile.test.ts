import assert from "node:assert/strict";
import { test } from "node:test";
import { passesTurnstile } from "../turnstile";

const reply = (body: unknown, status = 200) => async () => Response.json(body, { status });
const unused = async () => assert.fail("should not call Cloudflare");

test("passes only when Cloudflare confirms the token", async () => {
  assert.equal(await passesTurnstile("token", "secret", reply({ success: true })), true);
  assert.equal(await passesTurnstile("token", "secret", reply({ success: false })), false);
  assert.equal(await passesTurnstile("token", "secret", reply({ success: "yes" })), false);
});

test("refuses a missing or impossible token without calling Cloudflare", async () => {
  for (const token of [undefined, "", 1, { a: 1 }, "x".repeat(2049)]) {
    assert.equal(await passesTurnstile(token, "secret", unused), false);
  }
});

test("throws rather than letting anyone through when Cloudflare can't answer", async () => {
  await assert.rejects(passesTurnstile("token", "secret", reply({}, 500)));
  await assert.rejects(passesTurnstile("token", "secret", async () => { throw new Error("offline"); }));
  await assert.rejects(
    passesTurnstile("token", "bad", reply({ success: false, "error-codes": ["invalid-input-secret"] }))
  );
});
