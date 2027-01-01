import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

import { GET as fileRoute } from "../src/app/api/apps/[slug]/releases/[build]/route";
import { GET as updateRoute } from "../src/app/api/apps/[slug]/update/route";
import { GET as usersRoute } from "../src/app/api/admin/users/route";
import { apps } from "../src/lib/apps";
import { check, issue } from "../src/lib/licensing";
import { seal, signingKey, unseal } from "../src/lib/licensing/pass";
import { updateRights } from "../src/lib/licensing/updates";
import { runningTrials, users } from "../src/lib/licensing/versions";
import { prisma } from "../src/lib/prisma";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

const app = apps.inziteaudio, nonce = "abcdefghijklmnop", start = new Date();
const device = (n: number) => String(n).padStart(64, "0"), days = (n: number) => new Date(start.getTime() + n * 86400_000);
const pass = async (n: number, key?: string, version = "1.0.4", at = start) => {
  const answer = await check({ app, device: device(n), nonce, key, version }, at);
  assert.ok("pass" in answer, JSON.stringify(answer));
  return `Bearer ${answer.pass}`;
};

beforeEach(async () => {
  await prisma.versionSeen.deleteMany();
  await prisma.trial.deleteMany();
  await prisma.licence.deleteMany();
  await prisma.release.deleteMany();
});
after(() => prisma.$disconnect());

test("each update of a computer is listed once, from its trial into its licence", async () => {
  const { key } = await issue({ app: app.slug, email: "a@example.com", name: "Ann" }, start);
  await pass(1, undefined, "1.0.1");
  await pass(1, undefined, "1.0.1", days(1));
  await pass(1, undefined, "1.0.3", days(2));
  await pass(1, key!, "1.0.3", days(3));
  await pass(1, key!, "1.0.4", days(4));
  await pass(2, undefined, "1.0.4", days(1));
  const [one, two] = await users(app.slug, days(5));
  assert.deepEqual(one.history, [{ version: "1.0.4", at: days(4) }, { version: "1.0.3", at: days(2) }, { version: "1.0.1", at: start }]);
  assert.deepEqual([one.version, one.firstSeen, one.lastSeen, one.licence?.email, one.licence?.isActive, !!one.trialEndsAt], ["1.0.4", start, days(4), "a@example.com", true, true]);
  assert.deepEqual([one.trialStartedAt, two.trialStartedAt, two.trialEndsAt], [start, days(1), days(1 + app.trialDays)]);
  assert.deepEqual([two.device, two.licence, two.history.length], [device(2), null, 1]);
  assert.deepEqual(await users("another"), []);
});

test("a trial runs until it ends or a licence is used", async () => {
  const { id, key } = await issue({ app: app.slug, email: "a@example.com" }, start);
  await pass(1);
  await pass(2);
  await pass(2, key!);
  assert.equal(await runningTrials(app.slug, start), 1);
  // A licence that was taken back leaves what is left of the trial.
  await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  assert.equal(await runningTrials(app.slug, start), 2);
  assert.equal(await runningTrials("another", start), 0);
  assert.equal(await runningTrials(app.slug, days(app.trialDays)), 0);
});

test("the version a computer had before the list was kept comes first", async () => {
  await pass(1, undefined, "1.0.1");
  await prisma.versionSeen.deleteMany();
  await pass(1, undefined, "1.0.4", days(1));
  assert.deepEqual((await users())[0].history.map((h) => h.version), ["1.0.4", "1.0.1"]);
});

test("only what looks like a version is listed", async () => {
  for (const version of ["", "<b>1</b>", "1", "1.2.3.4", "9".repeat(40)]) await pass(1, undefined, version);
  assert.equal(await prisma.versionSeen.count(), 0);
});

test("a pass can't be forged or changed", () => {
  const good = { v: 1 as const, app: app.slug, device: device(1), kind: "trial" as const, until: 1, refresh: 1, issued: 1, nonce };
  const text = seal(good), other = seal(good, signingKey(randomBytes(32).toString("base64")));
  assert.deepEqual(unseal(text), good);
  const [body, signature] = text.split("."), changed = Buffer.from(JSON.stringify({ ...good, device: device(2) })).toString("base64url");
  for (const bad of [other, `${changed}.${signature}`, body, `${body}.`, "", "a.b", `${text}.x`]) assert.equal(unseal(bad), null, bad);
});

test("updates are for a running trial or licence", async () => {
  const { id, key } = await issue({ app: app.slug, email: "a@example.com", days: 30 }, start);
  const trial = await pass(1), licence = await pass(2, key!);
  for (const p of [trial, licence]) {
    assert.equal((await updateRights(app.slug, p, start)).mayUpdate, true);
    assert.equal((await updateRights("another", p, start)).mayUpdate, false);
  }
  for (const none of [null, "", "Bearer ", "Bearer x.y", trial.slice(7)]) assert.equal((await updateRights(app.slug, none, start)).mayUpdate, false);
  assert.equal((await updateRights(app.slug, trial, days(app.trialDays + 1))).mayUpdate, false);
  assert.equal((await updateRights(app.slug, licence, days(29))).mayUpdate, true);
  assert.equal((await updateRights(app.slug, licence, days(31))).mayUpdate, false);
  await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  assert.equal((await updateRights(app.slug, licence, start)).mayUpdate, false);
});

test("the site offers later builds only to them, and older copies still reach the last open one", async () => {
  const open = app.lastOpenBuild, bytes = new Uint8Array([1]);
  for (const build of [open, open + 1]) await prisma.release.create({ data: { app: app.slug, version: `1.${build}.0`, build, notes: "", size: 1, disk: bytes, archive: bytes, manifest: `m${build}`, isPublished: true } });
  const ask = async (authorization?: string) => {
    const request = () => new NextRequest("https://apps.inzite.com/x", { headers: authorization ? { authorization } : {} });
    const info = await (await updateRoute(request(), { params: Promise.resolve({ slug: app.slug }) })).json();
    const files = await Promise.all([open, open + 1].map(async (build) => (await fileRoute(request(), { params: Promise.resolve({ slug: app.slug, build: String(build) }) })).status));
    return [info.build, info.manifest, info.needsLicence, ...files];
  };
  assert.deepEqual(await ask(), [open, `m${open}`, true, 200, 403]);
  assert.deepEqual(await ask(await pass(1)), [open + 1, `m${open + 1}`, false, 200, 200]);
  await prisma.trial.updateMany({ data: { endsAt: new Date(0) } });
  assert.deepEqual((await ask(await pass(2)))[0], open + 1);
});

test("the list of users is only for the admin", async () => {
  // Outside a request there is no cookie to read, so this is refused or throws, and never answers.
  const answer = await usersRoute(new NextRequest("https://apps.inzite.com/api/admin/users")).catch(() => null);
  assert.ok(!answer || answer.status === 401);
});
