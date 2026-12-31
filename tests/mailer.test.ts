import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import nodemailer from "nodemailer";

import { mailer } from "../src/lib/payments/key-email";

const sent: Record<string, unknown>[] = [];
mock.method(nodemailer, "createTransport", () => ({ sendMail: async (options: Record<string, unknown>) => void sent.push(options) }));

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

test("replies to a customer's email go to the contact address", async () => {
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_USER: "sender@example.com", SMTP_PASSWORD: "x", CONTACT_EMAIL: "help@example.com" });
  await mailer("buyer@example.com", { subject: "Hello", text: "Text" });
  assert.deepEqual([sent[0].to, sent[0].replyTo], ["buyer@example.com", "help@example.com"]);
});
