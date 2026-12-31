import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionToken, revokeSessionToken, verifySessionToken } from "../session-token";

const DAY = 24 * 60 * 60 * 1000;

test("a token works until it expires", () => {
  const token = createSessionToken("secret", DAY, 0);
  assert.equal(verifySessionToken(token, "secret", 0), true);
  assert.equal(verifySessionToken(token, "secret", DAY - 1), true);
  assert.equal(verifySessionToken(token, "secret", DAY), false);
});

test("a changed expiry or another secret is refused", () => {
  const token = createSessionToken("secret", DAY, 0);
  const [, nonce, signature] = token.split(".");
  assert.equal(verifySessionToken(`${DAY * 100}.${nonce}.${signature}`, "secret", 0), false);
  assert.equal(verifySessionToken(token, "other", 0), false);
});

test("malformed tokens, including the old format, are refused without throwing", () => {
  for (const token of ["", "admin", "admin.abc", "a.b.c", "1.2.3.4", "é.é.é", `${DAY}.x.${"é".repeat(64)}`]) {
    assert.equal(verifySessionToken(token, "secret", 0), false, token);
  }
});

test("logging out ends that session only", () => {
  const one = createSessionToken("secret", DAY, 0);
  const two = createSessionToken("secret", DAY, 0);
  revokeSessionToken(one, "secret", 0);
  assert.equal(verifySessionToken(one, "secret", 1), false);
  assert.equal(verifySessionToken(two, "secret", 1), true);
});
