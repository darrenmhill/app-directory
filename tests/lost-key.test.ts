import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";

import { showKey } from "../src/app/apps/inziteaudio/key/[token]/actions";
import { apps } from "../src/lib/apps";
import { check, issue } from "../src/lib/licensing";
import { makeLink, spendLink, viewLink } from "../src/lib/licensing/key-link";
import { requestLostKey } from "../src/lib/licensing/lost-key";
import type { Mailer } from "../src/lib/payments/key-email";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { middleware } from "../src/middleware";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

const secret = randomBytes(32).toString("base64");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
// The Server Action sends with the real mailer, so the mail server is what is faked
Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_USER: "shop@example.com", SMTP_PASSWORD: "x", CONTACT_EMAIL: "me@example.com" });
let posted: { to: string; subject: string; text: string }[] = [];
let down = false, stuck = false;
mock.method(nodemailer, "createTransport", () => ({
  sendMail: async (mail: (typeof posted)[number]) => {
    if (down) throw new Error("mail is down");
    if (stuck) await new Promise(() => {});
    posted.push(mail);
  },
}));
mock.method(console, "error", () => {});

const app = apps.inziteaudio;
const device = "0".repeat(64), nonce = "abcdefghijklmnop";
const sell = async (email = "a@example.com") => {
  const { id, key } = await issue({ app: app.slug, email });
  return { id, key: key! };
};

let sent: { to: string; subject: string; text: string }[] = [];
const send = async (to: string, mail: { subject: string; text: string }) => void sent.push({ to, ...mail });
const limits = () => ({ send: send as Mailer, perEmail: new SlidingLimit(3, 3600_000), perVisitor: new SlidingLimit(3, 3600_000) });
const post = (body: unknown, type = "application/json", ip = "192.0.2.1") =>
  new Request("http://localhost/api/apps/inziteaudio/lost-key", { method: "POST", headers: { "content-type": type, "x-real-ip": ip }, body: JSON.stringify(body) });
const ask = (email: unknown, deps = limits(), ip?: string) => requestLostKey(post({ email }, undefined, ip), deps);
const answer = async (response: Response) => [response.status, await response.json()];
const same = [200, { ok: true }];
// Emails and notices go after the answer, so tests wait for them, or a while to see that none comes.
const pause = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => pause(300);
async function until(done: () => unknown) {
  for (let n = 0; n < 250; n++, await pause()) if (await done()) return;
  assert.fail("It never happened");
}
const soon = <T>(work: Promise<T>) => Promise.race([work, pause(3000).then(() => assert.fail("It was kept waiting"))]);
const notice = async () => {
  await until(() => prisma.licenceNotice.count());
  return prisma.licenceNotice.findFirstOrThrow();
};

beforeEach(async () => {
  sent = [];
  posted = [];
  down = false;
  stuck = false;
  process.env.KEY_LINK_SECRET = secret;
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

test("an unknown address gets the same answer and no email", async () => {
  await sell();
  assert.deepEqual(await answer(await ask("nobody@example.com")), same);
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(await prisma.keyLink.count(), 0);
});

test("a known address gets one email, with a link for each licence that still works", async () => {
  const one = await sell("Buyer@Example.com"), two = await sell("buyer@example.com");
  const revoked = await sell("buyer@example.com"), expired = await sell("buyer@example.com");
  await prisma.licence.update({ where: { id: revoked.id }, data: { isRevoked: true } });
  await prisma.licence.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

  assert.deepEqual(await answer(await ask("  BUYER@example.COM ")), same);
  await until(() => sent.length);
  await settle();

  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.to.toLowerCase(), "buyer@example.com");
  assert.equal(mail.subject, "Your new InziteAudio key link");
  assert.ok(mail.text.startsWith("Someone asked for a new InziteAudio key. If it was you, open the link for your licence within 1 hour. If it was not you, ignore this email; nothing changes."));
  const lines = mail.text.split("\n").filter((line) => line.includes("/key/"));
  assert.equal(lines.length, 2);
  for (const licence of [one, two]) {
    const end = licence.key.replaceAll("-", "").slice(-5);
    assert.ok(lines.some((line) => line.startsWith(`InziteAudio, key ending in ${end}: https://apps.inzite.com/audio/key/`)), end);
    assert.doesNotMatch(mail.text, new RegExp(licence.key));
  }
  const links = await prisma.keyLink.findMany();
  assert.deepEqual(links.map((l) => [l.purpose, l.licenceId]).sort(), [["lost", one.id], ["lost", two.id]].sort());
  // Asking changes nothing.
  assert.equal((await check({ app, device, nonce, key: one.key })).hasOwnProperty("pass"), true);
});

test("an underscore in an address matches only itself", async () => {
  await sell("axb@example.com");
  assert.deepEqual(await answer(await ask("a_b@example.com")), same);
  await settle();
  assert.equal(sent.length, 0);
});

test("a fourth request for one address in an hour is answered the same, with no email", async () => {
  await sell();
  const deps = limits();
  for (let n = 1; n <= 3; n++) await ask(n === 2 ? " A@Example.com" : "a@example.com", deps, `192.0.2.${n}`);
  await until(() => sent.length === 3);
  assert.deepEqual(await answer(await ask("a@example.com", deps, "192.0.2.4")), same);
  await settle();
  assert.equal(sent.length, 3);
});

test("a fourth request from one visitor in an hour is refused", async () => {
  const deps = limits();
  for (let n = 1; n <= 3; n++) await ask(`n${n}@example.com`, deps);
  assert.deepEqual(await answer(await ask("n4@example.com", deps)), [429, { error: "Too many requests. Please try again in an hour." }]);
});

test("the answer does not wait for the mail server, and a failed email changes nothing", async () => {
  await sell();
  let tried = 0;
  const never = { ...limits(), send: () => (tried++, new Promise<void>(() => {})) };
  assert.deepEqual(await answer(await soon(ask("a@example.com", never))), same);
  const failing = { ...limits(), send: async () => { tried++; throw new Error("mail is down"); } };
  assert.deepEqual(await answer(await ask("a@example.com", failing)), same);
  await until(() => tried === 2);
});

test("a known address is answered before its links are made", async () => {
  await sell();
  // While this holds the table, no link can be saved.
  await prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('LOCK TABLE "KeyLink" IN EXCLUSIVE MODE');
    assert.deepEqual(await answer(await soon(ask("a@example.com"))), same);
    assert.equal(sent.length, 0);
  }, { timeout: 10_000 });
  await until(() => sent.length);
});

test("the security check must pass when a secret is set", async () => {
  await sell();
  let success = false;
  const fetching = mock.method(globalThis, "fetch", async () => Response.json({ success }));
  try {
    const deps = { ...limits(), turnstileSecret: "s" };
    const attempt = () => requestLostKey(post({ email: "a@example.com", turnstileToken: "t" }), deps);
    const refused = await attempt();
    assert.equal(refused.status, 400);
    assert.equal(sent.length, 0);
    success = true;
    assert.deepEqual(await answer(await attempt()), same);
    await until(() => sent.length === 1);
    fetching.mock.mockImplementation(async () => { throw new Error("unreachable"); });
    assert.equal((await attempt()).status, 503);
  } finally {
    fetching.mock.restore();
  }
});

test("only JSON with an email address is taken", async () => {
  assert.equal((await requestLostKey(post({ email: "a@example.com" }, "text/plain"), limits())).status, 415);
  for (const email of [undefined, "", "not an address", 3, `${"a".repeat(250)}@example.com`]) assert.equal((await ask(email)).status, 400);
});

test("without the link secret nothing is sent", async () => {
  await sell();
  delete process.env.KEY_LINK_SECRET;
  assert.deepEqual(await answer(await ask("a@example.com")), [503, { error: "This is not available right now." }]);
  assert.equal(sent.length, 0);
});

test("looking at a link changes nothing", async () => {
  const { id, key } = await sell();
  const token = await makeLink(id, "deliver", key);
  await viewLink(token);
  assert.equal((await viewLink(token)).state, "ready");
  assert.equal((await spendLink(token))?.key, key);
});

test("the button shows a delivered key once, with no notice", async () => {
  const { id, key } = await sell();
  const token = await makeLink(id, "deliver", key);
  assert.deepEqual(await showKey(token), { key, purpose: "deliver" });
  assert.deepEqual(await showKey(token), { gone: true });
  await settle();
  assert.equal(posted.length, 0);
});

test("the button makes a new key and tells the customer", async () => {
  const { id, key } = await sell();
  const made = await showKey(await makeLink(id, "lost"));
  assert.ok("key" in made && made.purpose === "lost" && made.key !== key);
  assert.deepEqual(await check({ app, device, nonce, key }), { problem: "unknown-key" });
  await notice();
  assert.equal(posted.length, 1);
  assert.ok(posted[0].text.startsWith(`A new key was made for your InziteAudio licence. Your old key ending in ${key.replaceAll("-", "").slice(-5)} no longer works.`));
});

test("a notice that fails still shows the key", async () => {
  const { id } = await sell();
  down = true;
  const made = await showKey(await makeLink(id, "lost"));
  assert.ok("key" in made);
  assert.equal((await notice()).error, "mail is down");
});

test("a mail server that never answers does not keep the key back", async () => {
  const { id } = await sell();
  stuck = true;
  const made = await soon(showKey(await makeLink(id, "lost")));
  assert.ok("key" in made);
});

test("anything but a token is gone", async () => {
  for (const bad of ["", "nonsense", 5 as unknown as string, undefined as unknown as string]) assert.deepEqual(await showKey(bad), { gone: true });
});

test("key pages are not cached and send no referrer to other sites", () => {
  for (const path of ["/audio/key/abc", "/key/abc", "/apps/inziteaudio/key/abc", "/Audio/Key/abc"]) {
    const { headers } = middleware(new NextRequest(`http://localhost${path}`));
    assert.equal(headers.get("referrer-policy"), "same-origin", path);
    assert.equal(headers.get("cache-control"), "no-store", path);
  }
  const other = middleware(new NextRequest("http://localhost/audio/support")).headers;
  assert.equal(other.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(other.get("cache-control"), null);
});
