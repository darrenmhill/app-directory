import assert from "node:assert/strict";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { after, beforeEach, test } from "node:test";

import { apps } from "../src/lib/apps";
import { check, issue, MOVES, release, renew, replaceKey, resetMoves, OFFLINE_DAYS } from "../src/lib/licensing";
import { publicKey, signingKey } from "../src/lib/licensing/pass";
import { prisma } from "../src/lib/prisma";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
const app = apps.inziteaudio, other = { ...app, slug: "another" };
const device = (n: number) => n.toString(16).padStart(64, "0"), nonce = "abcdefghijklmnop";
const start = new Date("2027-01-01T10:00:00Z"), hours = (n: number) => new Date(start.getTime() + n * 3600_000), days = (n: number) => hours(24 * n);

/** Reads a pass as an app does: only if the signature is right. */
function open(answer: object) {
  assert.ok("pass" in answer && typeof answer.pass === "string", JSON.stringify(answer));
  const [body, signature] = answer.pass.split(".");
  assert.ok(verify(null, Buffer.from(body), createPublicKey(signingKey()), Buffer.from(signature, "base64url")));
  return JSON.parse(Buffer.from(body, "base64url").toString());
}

beforeEach(async () => {
  await prisma.licence.deleteMany();
  await prisma.trial.deleteMany();
});
after(() => prisma.$disconnect());

test("a trial lasts 7 days from the first use, once for each computer and app", async () => {
  const pass = open(await check({ app, device: device(1), nonce }, start));
  assert.deepEqual([pass.kind, pass.until, pass.refresh, pass.nonce, pass.device, pass.app], ["trial", days(7).getTime() / 1000, pass.until, nonce, device(1), "inziteaudio"]);
  assert.equal(open(await check({ app, device: device(1), nonce }, hours(167))).until, pass.until);
  assert.deepEqual(await check({ app, device: device(1), nonce }, days(7)), { problem: "trial-over", endedAt: pass.until });
  assert.deepEqual(await check({ app, device: device(1), nonce }, days(400)), { problem: "trial-over", endedAt: pass.until });
  assert.equal(open(await check({ app, device: device(2), nonce }, days(400))).kind, "trial");
  assert.equal(open(await check({ app: other, device: device(1), nonce }, days(400))).app, "another");
});

test("a licence lasts a year, on so many computers, and works offline for a while", async () => {
  const { key } = await issue({ app: "inziteaudio", email: "a@example.com" }, start);
  assert.match(key!, /^IA(-[2-9A-HJ-NP-Z]{5}){4}$/);
  const typed = key!.toLowerCase().replaceAll("-", " ");
  const pass = open(await check({ app, device: device(1), nonce, key: typed }, days(1)));
  assert.deepEqual([pass.kind, pass.until, pass.refresh, pass.key], ["licence", days(365).getTime() / 1000, days(1 + OFFLINE_DAYS).getTime() / 1000, key!.slice(-5)]);
  // Never past what was paid for.
  assert.equal(open(await check({ app, device: device(1), nonce, key: key! }, days(360))).refresh, pass.until);
  open(await check({ app, device: device(2), nonce, key: key! }, days(2)));
  assert.deepEqual(await check({ app, device: device(3), nonce, key: key! }, days(2)), { problem: "too-many-devices" });
  assert.equal(await release(app, device(1), key!), true);
  open(await check({ app, device: device(3), nonce, key: key! }, days(2)));
  assert.deepEqual(await check({ app, device: device(2), nonce, key: key! }, days(365)), { problem: "expired", endedAt: pass.until });
});

test("a pass says when the licence renews, only while renewal is on", async () => {
  const { id, key } = await issue({ app: "inziteaudio", email: "a@example.com" }, start);
  const ask = () => check({ app, device: device(1), nonce, key: key! }, days(1));
  assert.equal("renews" in open(await ask()), false);
  const renewsAt = new Date(days(363).getTime() + 1234);
  await prisma.licence.update({ where: { id }, data: { renewal: "active", renewsAt } });
  assert.equal(open(await ask()).renews, Math.floor(renewsAt.getTime() / 1000));
  for (const renewal of ["cancelling", "past_due", "ended"]) {
    await prisma.licence.update({ where: { id }, data: { renewal } });
    assert.equal("renews" in open(await ask()), false, renewal);
  }
  await prisma.licence.update({ where: { id }, data: { renewal: "active", renewsAt: null } });
  assert.equal("renews" in open(await ask()), false);
});

test("two computers can't both take the last place", async () => {
  const { key } = await issue({ app: "inziteaudio", email: "a@example.com", maxDevices: 1 }, start);
  const answers = await Promise.all([1, 2, 3, 4].map((n) => check({ app, device: device(n), nonce, key: key! }, start)));
  assert.equal(answers.filter((a) => "pass" in a).length, 1);
});

test("a licence is for one app only", async () => {
  const { key } = await issue({ app: "inziteaudio", email: "a@example.com" }, start);
  assert.deepEqual(await check({ app: other, device: device(1), nonce, key: key! }, start), { problem: "other-app" });
  assert.deepEqual(await check({ app, device: device(1), nonce, key: "IA-22222-22222-22222-22222" }, start), { problem: "unknown-key" });
  await assert.rejects(issue({ app: "nothing", email: "a@example.com" }));
});

test("licences can be renewed, revoked and given a new key", async () => {
  const { id, key } = await issue({ app: "inziteaudio", email: "a@example.com" }, start);
  // Early: nothing that was paid for is lost. Late: from today.
  assert.equal((await renew(id, undefined, days(300))).expiresAt.getTime(), days(730).getTime());
  assert.equal((await renew(id, 10, days(800))).expiresAt.getTime(), days(810).getTime());
  const fresh = await replaceKey(id);
  assert.deepEqual(await check({ app, device: device(1), nonce, key: key! }, start), { problem: "unknown-key" });
  open(await check({ app, device: device(1), nonce, key: fresh }, start));
  await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  assert.deepEqual(await check({ app, device: device(1), nonce, key: fresh }, start), { problem: "revoked" });
});

test("one payment makes one licence, and no key is stored", async () => {
  const first = await issue({ app: "inziteaudio", email: "a@example.com", reference: "pay_1" }, start);
  assert.deepEqual(await issue({ app: "inziteaudio", email: "a@example.com", reference: "pay_1" }, start), { id: first.id, key: null });
  assert.equal(await prisma.licence.count(), 1);
  assert.ok(!JSON.stringify(await prisma.licence.findMany()).includes(first.key!.replaceAll("-", "")) && !JSON.stringify(await prisma.licence.findMany()).includes(first.key!));
  assert.equal(Buffer.from(publicKey(), "base64").length, 32);
});

test("one address can't start trials without end, and trials that run go on", async () => {
  const no = () => false;
  assert.equal(await check({ app, device: device(1), nonce }, start, no), null);
  assert.equal(await prisma.trial.count(), 0);
  assert.equal(await prisma.versionSeen.count({ where: { device: device(1) } }), 0);
  open((await check({ app, device: device(1), nonce }, start))!);
  open((await check({ app, device: device(1), nonce }, hours(1), no))!);
});

test("a licence moves to a few new computers a year, and back and forth as often as you like", async () => {
  const { id, key } = await issue({ app: "inziteaudio", email: "a@example.com", maxDevices: 1, days: 800 }, start);
  const move = async (n: number, at = start) => {
    const answer = await check({ app, device: device(n), nonce, key: key! }, at);
    await release(app, device(n), key!);
    return "problem" in answer ? answer.problem : "ok";
  };
  for (let n = 0; n <= MOVES; n++) assert.equal(await move(n), "ok", String(n));
  assert.equal(await move(99), "too-many-moves");
  assert.equal(await move(0), "ok");
  assert.equal(await move(99, days(366)), "ok");
  for (let n = 100; n < 100 + MOVES; n++) assert.equal(await move(n, days(366)), "ok");
  assert.equal(await move(200, days(366)), "too-many-moves");
  await resetMoves(id);
  assert.equal(await move(200, days(366)), "ok");
});

test("computers that used a licence before moves were counted stay", async () => {
  const { id, key } = await issue({ app: "inziteaudio", email: "a@example.com" }, start);
  await prisma.activation.create({ data: { licenceId: id, device: device(1) } });
  open(await check({ app, device: device(1), nonce, key: key! }, start));
  assert.equal(await prisma.move.count(), 0);
});
