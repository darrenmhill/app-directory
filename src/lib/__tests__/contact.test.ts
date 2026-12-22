import assert from "node:assert/strict";
import { test } from "node:test";
import { contactEmail, contactSchema } from "../contact";
import { SlidingLimit } from "../sliding-limit";

const valid = { name: "Ann Lee", email: "ann@example.com", message: "Hello there" };

test("accepts a normal message and trims it", () => {
  assert.deepEqual(contactSchema.parse({ ...valid, name: "  Ann Lee " }), valid);
});

test("refuses blank fields, bad addresses and overlong messages", () => {
  for (const bad of [
    { ...valid, name: "   " },
    { ...valid, message: "" },
    { ...valid, email: "ann" },
    { ...valid, email: "ann@example.com, bob@example.com" },
    { ...valid, message: "x".repeat(5001) },
    { ...valid, name: ["Ann"] },
    null,
  ]) {
    assert.equal(contactSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("refuses line breaks in the name, which could add email headers", () => {
  assert.equal(contactSchema.safeParse({ ...valid, name: "Ann\r\nBcc: x@example.com" }).success, false);
});

test("sends from the site's mailbox, with replies going to the visitor", () => {
  const mail = contactEmail(valid, { from: "site@example.com", to: "owner@example.com" });
  assert.equal(mail.from.address, "site@example.com");
  assert.equal(mail.to, "owner@example.com");
  assert.deepEqual(mail.replyTo, { name: "Ann Lee", address: "ann@example.com" });
  assert.match(mail.subject, /Ann Lee/);
  assert.match(mail.text, /Hello there/);
  assert.match(mail.text, /ann@example\.com/);
});

test("limits each key within the window", () => {
  const limit = new SlidingLimit(2, 1000);
  assert.deepEqual([limit.allow("a", 0), limit.allow("a", 1), limit.allow("a", 2)], [true, true, false]);
  assert.equal(limit.allow("b", 2), true);
  assert.equal(limit.allow("a", 1001), true);
});
