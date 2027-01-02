import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import { PATCH as changeLicence } from "../src/app/api/admin/licences/[id]/route";
import { DELETE as deleteRelease, PATCH as changeRelease } from "../src/app/api/admin/releases/[id]/route";
import { GET as updateInfo } from "../src/app/api/apps/[slug]/update/route";
import { GET as updateFile } from "../src/app/api/apps/[slug]/releases/[build]/route";
import { apps } from "../src/lib/apps";
import { check, issue, replaceKey } from "../src/lib/licensing";
import { prisma } from "../src/lib/prisma";
import { currentVersion, newestRelease, releaseFile } from "../src/lib/releases";
import { createSessionToken } from "../src/lib/session-token";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";
process.env.LICENCE_PRIVATE_KEY = randomBytes(32).toString("base64");

// There is no request here, so the cookie that verifyAdmin reads is made by hand
let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));

const app = apps.inziteaudio, out = app.lastOpenBuild + 1, beta = out + 1;
const ids: Record<number, string> = {};
beforeEach(async () => {
  cookie = createSessionToken("test-secret", 60_000);
  await prisma.release.deleteMany();
  await prisma.licence.deleteMany();
  await prisma.trial.deleteMany();
  for (const build of [out, beta]) {
    const bytes = new Uint8Array(Buffer.from(`file ${build}`));
    ids[build] = (await prisma.release.create({ data: { app: app.slug, version: `9.0.${build}`, build, notes: `Notes ${build}`, size: bytes.length, disk: bytes, archive: bytes, manifest: `manifest ${build}`, isPublished: build === out, isBeta: build === beta } })).id;
  }
});
after(() => prisma.$disconnect());

/** A Mac with a licence, and what it shows the site. */
async function mac(getsBetas: boolean, device = "a".repeat(64)) {
  const { id, key } = await issue({ app: app.slug, email: "a@example.com" });
  await prisma.licence.update({ where: { id }, data: { getsBetas } });
  const answer = await check({ app, device, nonce: "n", key: key! });
  assert.ok("pass" in answer);
  return { id, proof: answer.pass };
}
const ask = (path: string, proof?: string) => new NextRequest(`https://apps.inzite.com/api/apps/${app.slug}/${path}`, { headers: proof ? { authorization: `Bearer ${proof}` } : {} });
const offered = async (proof?: string) => (await updateInfo(ask("update", proof), { params: Promise.resolve({ slug: app.slug }) })).json();
const load = async (build: number, proof?: string) => (await updateFile(ask(`releases/${build}`, proof), { params: Promise.resolve({ slug: app.slug, build: String(build) }) })).status;
const patchRelease = async (build: number, body: unknown) => (await changeRelease(new NextRequest("https://apps.inzite.com/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: ids[build] }) })).status;
const patchLicence = async (id: string, body: unknown) => (await changeLicence(new NextRequest("https://apps.inzite.com/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })).status;
const state = (build: number) => prisma.release.findUniqueOrThrow({ where: { id: ids[build] }, select: { isPublished: true, isBeta: true } });

test("a licence that gets betas is offered one, says so, and can load it", async () => {
  const { proof } = await mac(true);
  assert.deepEqual(await offered(proof), { manifest: `manifest ${beta}`, build: beta, notes: `Beta version.\nNotes ${beta}`, needsLicence: false });
  assert.equal(await load(beta, proof), 200);
  assert.equal(await load(out, proof), 200);
});

test("nobody else sees a beta: not another licence, a trial, or someone without either", async () => {
  const { proof } = await mac(false);
  const trial = await check({ app, device: "b".repeat(64), nonce: "n" });
  assert.ok("pass" in trial);
  for (const p of [proof, trial.pass]) {
    assert.deepEqual(await offered(p), { manifest: `manifest ${out}`, build: out, notes: null, needsLicence: false });
    assert.equal(await load(beta, p), 404);
  }
  assert.equal((await offered()).build, null);
  assert.notEqual(await load(beta), 200);
});

test("the web page, its download and the current version stay with what is out", async () => {
  assert.equal((await newestRelease(app.slug))?.build, out);
  assert.equal(await currentVersion(app), `9.0.${out}`);
  assert.equal(Buffer.from(await (await releaseFile(app.slug)).arrayBuffer()).toString(), `file ${out}`);
  assert.equal((await releaseFile(app.slug, beta)).status, 404);
});

test("a revoked or ended licence gets no betas", async () => {
  const { id, proof } = await mac(true);
  await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  assert.notEqual((await offered(proof)).build, beta);
  assert.notEqual(await load(beta, proof), 200);
  await prisma.licence.update({ where: { id }, data: { isRevoked: false, expiresAt: new Date(Date.now() - 1000) } });
  assert.notEqual((await offered(proof)).build, beta);
});

test("a newer version for everyone comes before an older beta", async () => {
  const { proof } = await mac(true);
  await prisma.release.update({ where: { id: ids[out] }, data: { build: beta + 1 } });
  assert.deepEqual(await offered(proof), { manifest: `manifest ${out}`, build: beta + 1, notes: null, needsLicence: false });
});

test("long notes of a beta still fit in what the app shows", async () => {
  const { proof } = await mac(true);
  await prisma.release.update({ where: { id: ids[beta] }, data: { customNotes: "a".repeat(1000) } });
  const { notes } = await offered(proof);
  assert.equal(notes.length, 1000);
  assert.match(notes, /^Beta version\.\na/);
});

test("a beta says so once, and a version for everyone not at all", async () => {
  const { proof } = await mac(true), before = await prisma.release.findUniqueOrThrow({ where: { id: ids[beta] } });
  await prisma.release.update({ where: { id: ids[beta] }, data: { customNotes: "", notes: "Beta version.\n- New" } });
  assert.equal((await offered(proof)).notes, "Beta version.\n- New");
  await prisma.release.update({ where: { id: ids[beta] }, data: { isBeta: false, isPublished: true } });
  assert.equal((await offered(proof)).notes, "- New");
  await prisma.release.update({ where: { id: ids[beta] }, data: { isBeta: true, isPublished: false, customNotes: before.customNotes, notes: before.notes } });
});

test("a release goes from beta to everyone, and withdrawing takes it from both", async () => {
  assert.equal(await patchRelease(beta, { isPublished: true }), 200);
  assert.deepEqual(await state(beta), { isPublished: true, isBeta: false });
  assert.equal(await patchRelease(beta, { isBeta: true }), 409);
  assert.equal(await patchRelease(beta, { isPublished: false }), 200);
  assert.deepEqual(await state(beta), { isPublished: false, isBeta: false });
  assert.equal(await patchRelease(beta, { isBeta: true }), 200);
  assert.deepEqual(await state(beta), { isPublished: false, isBeta: true });
  assert.equal(await patchRelease(beta, { isBeta: false }), 200);
  assert.deepEqual(await state(beta), { isPublished: false, isBeta: false });
});

test("a beta can't be deleted while it is offered", async () => {
  const remove = async () => (await deleteRelease(new NextRequest("https://apps.inzite.com/x", { method: "DELETE" }), { params: Promise.resolve({ id: ids[beta] }) })).status;
  assert.equal(await remove(), 409);
  await patchRelease(beta, { isBeta: false });
  assert.equal(await remove(), 200);
});

test("the admin switches betas for one licence, and a new key keeps them", async () => {
  const { id, proof } = await mac(false);
  const other = await mac(false, "c".repeat(64));
  assert.equal(await patchLicence(id, { action: "betas", isOn: true }), 200);
  assert.equal((await offered(proof)).build, beta);
  assert.equal((await offered(other.proof)).build, out);
  await replaceKey(id);
  assert.equal((await prisma.licence.findUniqueOrThrow({ where: { id } })).getsBetas, true);
  assert.equal(await patchLicence(id, { action: "betas", isOn: false }), 200);
  assert.equal((await offered(proof)).build, out);
  assert.equal(await patchLicence(id, { action: "betas" }), 400);
  cookie = undefined;
  assert.equal(await patchLicence(id, { action: "betas", isOn: true }), 401);
  assert.equal(await patchRelease(beta, { isBeta: false }), 401);
});
