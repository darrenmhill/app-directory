import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionToken, readSessionToken } from "../session-token";

const DAY = 24 * 60 * 60 * 1000;

test("a token works until it expires", () => {
  const token = createSessionToken("secret", DAY, 0);
  assert.equal(!!readSessionToken(token, "secret", 0), true);
  assert.equal(!!readSessionToken(token, "secret", DAY - 1), true);
  assert.equal(!!readSessionToken(token, "secret", DAY), false);
});

test("a changed expiry or another secret is refused", () => {
  const token = createSessionToken("secret", DAY, 0);
  const [, nonce, signature] = token.split(".");
  assert.equal(!!readSessionToken(`${DAY * 100}.${nonce}.${signature}`, "secret", 0), false);
  assert.equal(!!readSessionToken(token, "other", 0), false);
});

test("malformed tokens, including the old format, are refused without throwing", () => {
  for (const token of ["", "admin", "admin.abc", "a.b.c", "1.2.3.4", "é.é.é", `${DAY}.x.${"é".repeat(64)}`]) {
    assert.equal(!!readSessionToken(token, "secret", 0), false, token);
  }
});
