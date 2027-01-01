import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";

import { PATCH } from "../src/app/api/admin/licences/[id]/route";
import { apps } from "../src/lib/apps";
import { check, issue } from "../src/lib/licensing";
import { spendLink } from "../src/lib/licensing/key-link";
import { notify, reissueAndSend } from "../src/lib/licensing/notices";
import { actOnSubscription } from "../src/lib/payments/admin";
import { deliverKey, keyEmail, mailer, type Mailer } from "../src/lib/payments/key-email";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

process.env.COOKIE_SECRET = "test-secret";
process.env.KEY_LINK_SECRET = randomBytes(32).toString("base64");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
delete process.env.STRIPE_PORTAL_LOGIN_URL;
// The routes send with the real mailer, so the mail server is what is faked
Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_USER: "shop@example.com", SMTP_PASSWORD: "x", CONTACT_EMAIL: "me@example.com" });
let posted: { to: string; subject: string; text: string }[] = [];
let down = false;
mock.method(nodemailer, "createTransport", () => ({
  sendMail: async (mail: (typeof posted)[number]) => {
    if (down) throw new Error("mail is down");
    posted.push(mail);
  },
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => ({ value: createSessionToken("test-secret", 60_000) }) }));

beforeEach(async () => {
  posted = [];
  down = false;
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

const HELP = "\n\nHelp: https://apps.inzite.com/audio/support";
const sell = async () => {
  const { id, key } = await issue({ app: "inziteaudio", email: "a@example.com" });
  return { id, key: key! };
};
const stored = (id: string) => prisma.licence.findUniqueOrThrow({ where: { id } });
const notices = () => prisma.licenceNotice.findMany({ orderBy: { createdAt: "asc" } });
const token = (text: string) => text.match(/https:\/\/apps\.inzite\.com\/audio\/key\/([A-Za-z0-9_-]+)/)![1];
function recorder() {
  const sent: { to: string; subject: string; text: string }[] = [];
  const send: Mailer = async (to, mail) => void sent.push({ to, ...mail });
  return { sent, send };
}
const patch = async (id: string, action: string) => {
  const response = await PATCH(new NextRequest(`https://apps.inzite.com/api/admin/licences/${id}`, { method: "PATCH", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) });
  return [response.status, await response.json()];
};

test("the delivery email has a link that shows the key, and never the key", async () => {
  const { id, key } = await sell(), { sent, send } = recorder();
  assert.equal(await deliverKey(id, key, send), true);
  assert.equal(sent.length, 1);
  const [{ to, subject, text }] = sent;
  assert.deepEqual([to, subject], ["a@example.com", "Your InziteAudio licence"]);
  assert.ok(text.startsWith("Your InziteAudio licence is ready. Open this link to see your key. It works once, within 72 hours:\n\nhttps://apps.inzite.com/audio/key/"));
  assert.ok(text.endsWith(HELP));
  assert.ok(!`${subject}\n${text}`.includes(key));
  assert.equal((await spendLink(token(text)))?.key, key);
});

test("without the link secret the delivery fails, and says why", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id, key } = await sell(), { sent, send } = recorder();
  const secret = process.env.KEY_LINK_SECRET;
  delete process.env.KEY_LINK_SECRET;
  try {
    assert.equal(await deliverKey(id, key, send), false);
  } finally {
    process.env.KEY_LINK_SECRET = secret;
  }
  assert.deepEqual([sent.length, (await stored(id)).keyEmailError], [0, "KEY_LINK_SECRET is not set"]);
});

test("each notice has its exact words and is logged", async () => {
  const { id } = await sell(), { sent, send } = recorder();
  for (const kind of ["revoked", "restored", "reissued"] as const) assert.equal(await notify(id, kind, "ABCDE", send), true);
  assert.deepEqual(sent.map((m) => [m.to, m.subject, m.text]), [
    ["a@example.com", "Your InziteAudio key has been stopped", `Your InziteAudio key ending in ABCDE has been stopped and no longer works. If you did not expect this, reply to this email.${HELP}`],
    ["a@example.com", "Your InziteAudio key works again", `Your InziteAudio key ending in ABCDE works again.${HELP}`],
    ["a@example.com", "A new InziteAudio key was made", `A new key was made for your InziteAudio licence. Your old key ending in ABCDE no longer works.${HELP}`],
  ]);
  assert.deepEqual((await notices()).map((n) => [n.licenceId, n.kind, n.keyEnd, n.sentAt !== null, n.error]),
    ["revoked", "restored", "reissued"].map((kind) => [id, kind, "ABCDE", true, ""]));
});

test("a notice that fails is logged with the error, and nothing is thrown", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id } = await sell();
  assert.equal(await notify(id, "revoked", "ABCDE", async () => { throw new Error("Mailbox full"); }), false);
  assert.deepEqual((await notices()).map((n) => [n.sentAt, n.error]), [[null, "Mailbox full"]]);
  assert.equal(await notify("none", "revoked", "ABCDE", recorder().send), false);
  await prisma.licence.update({ where: { id }, data: { app: "nothing" } });
  const { sent, send } = recorder();
  assert.equal(await notify(id, "restored", "ABCDE", send), false);
  assert.equal(sent.length, 0);
});

test("a reissue stops the old key, frees the Macs, and sends one link and one notice", async () => {
  const { id, key } = await sell(), { sent, send } = recorder();
  const ask = (k: string) => check({ app: apps.inziteaudio, device: "0".repeat(64), nonce: "abcdefghijklmnop", key: k });
  await ask(key);
  const { keyEnd } = await stored(id);
  const made = (await reissueAndSend(id, send))!;
  assert.equal(made.emailed, true);
  // The admin can pass on the same link by other means.
  assert.ok(sent[0].text.includes(`${made.link}\n`));
  assert.deepEqual(await ask(key), { problem: "unknown-key" });
  assert.equal(await prisma.activation.count({ where: { licenceId: id } }), 0);
  assert.deepEqual(sent.map((m) => m.subject), ["Your InziteAudio licence", "A new InziteAudio key was made"]);
  assert.ok(sent[1].text.includes(`ending in ${keyEnd} no longer works`));
  assert.deepEqual((await notices()).map((n) => [n.kind, n.keyEnd]), [["reissued", keyEnd]]);
  const fresh = (await spendLink(token(sent[0].text)))!.key;
  assert.notEqual(fresh, key);
  for (const m of sent) for (const k of [key, fresh]) assert.ok(!`${m.subject}\n${m.text}`.includes(k));
});

test("a reissue that can't make its link changes nothing and sends nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id, key } = await sell(), { sent, send } = recorder();
  await check({ app: apps.inziteaudio, device: "0".repeat(64), nonce: "abcdefghijklmnop", key });
  const before = await stored(id), secret = process.env.KEY_LINK_SECRET;
  try {
    for (const [value, problem] of [[undefined, "KEY_LINK_SECRET is not set"], ["short", "KEY_LINK_SECRET must be 32 bytes in base64"]] as const) {
      if (value === undefined) delete process.env.KEY_LINK_SECRET;
      else process.env.KEY_LINK_SECRET = value;
      assert.equal(await reissueAndSend(id, send), null, problem);
      assert.deepEqual(await stored(id), before, problem);
    }
  } finally {
    process.env.KEY_LINK_SECRET = secret;
  }
  assert.equal(await prisma.activation.count({ where: { licenceId: id } }), 1);
  assert.deepEqual([sent.length, await notices(), await prisma.keyLink.count()], [0, [], 0]);
});

test("the mailer sends plain text from Inzite", async () => {
  await mailer("a@example.com", { subject: "Hello", text: "There" });
  assert.deepEqual(posted, [{ from: { name: "Inzite", address: "shop@example.com" }, to: "a@example.com", replyTo: process.env.CONTACT_EMAIL, subject: "Hello", text: "There" }]);
});

test("the delivery email says what the buyer needs", () => {
  const mail = {
    appName: "InziteAudio", link: "https://apps.inzite.com/audio/key/abc", maxDevices: 2, renewsAt: new Date("2028-01-01T00:00:00Z"),
    portalUrl: "https://billing.example.com/p/login", supportUrl: "https://apps.inzite.com/audio/support",
  };
  const { text } = keyEmail(mail);
  for (const part of [mail.link, "2 Macs", "1 January 2028", mail.portalUrl]) assert.ok(text.includes(part), part);
  assert.ok(text.endsWith(`\n\nHelp: ${mail.supportUrl}`));
  const plain = keyEmail({ ...mail, maxDevices: 1, renewsAt: null, portalUrl: null }).text;
  assert.match(plain, /1 Mac\b/);
  assert.doesNotMatch(plain, /renews|null|billing/);
});

test("Revoke and Restore tell the customer once, when they change something", async () => {
  const { id } = await sell();
  for (const action of ["restore", "revoke", "revoke", "restore", "restore"]) assert.deepEqual(await patch(id, action), [200, { ok: true }], action);
  assert.deepEqual(posted.map((m) => m.subject), ["Your InziteAudio key has been stopped", "Your InziteAudio key works again"]);
  assert.equal((await stored(id)).isRevoked, false);
});

test("a notice that fails changes nothing about the answer", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id } = await sell();
  down = true;
  assert.deepEqual(await patch(id, "revoke"), [200, { ok: true }]);
  assert.equal((await stored(id)).isRevoked, true);
  assert.deepEqual((await notices()).map((n) => n.error), ["mail is down"]);
});

test("New key on the licences page emails a link and doesn't answer with the key", async (t) => {
  const { id } = await sell();
  const before = await stored(id);
  const [status, answer] = await patch(id, "new-key");
  assert.deepEqual([status, answer], [200, { ok: true, emailed: true, email: "a@example.com", link: answer.link }]);
  assert.ok(posted[0].text.includes(`${answer.link}\n`));
  assert.notEqual((await stored(id)).keyHash, before.keyHash);
  assert.deepEqual(posted.map((m) => m.subject), ["Your InziteAudio licence", "A new InziteAudio key was made"]);
  t.mock.method(console, "error", () => {});
  down = true;
  const unsent = (await patch(id, "new-key"))[1];
  assert.equal(unsent.emailed, false);
  // The email failed, and the link still works.
  assert.ok((await spendLink(token(unsent.link)))?.key);
});

test("New key without the link secret says so, and the old key still works", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id } = await sell();
  const before = await stored(id), secret = process.env.KEY_LINK_SECRET;
  delete process.env.KEY_LINK_SECRET;
  try {
    assert.deepEqual(await patch(id, "new-key"), [503, { error: "Key links are not set up (KEY_LINK_SECRET). The old key still works." }]);
  } finally {
    process.env.KEY_LINK_SECRET = secret;
  }
  assert.deepEqual([await stored(id), posted, await notices()], [before, [], []]);
});

test("Cancel now tells the customer once", async () => {
  const { id } = await sell(), { sent, send } = recorder();
  await prisma.licence.update({ where: { id }, data: { stripeSubscriptionId: "sub_1", renewal: "active" } });
  for (let i = 0; i < 2; i++) assert.equal((await actOnSubscription(id, "cancel-now", fakeStripe(), send)).status, 200);
  assert.deepEqual(sent.map((m) => m.subject), ["Your InziteAudio key has been stopped"]);
  const now = await stored(id);
  assert.deepEqual([now.isRevoked, now.renewal], [true, "ended"]);
});
