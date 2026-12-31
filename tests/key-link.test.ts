import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";

import { apps } from "../src/lib/apps";
import { check, issue } from "../src/lib/licensing";
import { hashKey, tidyKey } from "../src/lib/licensing/keys";
import { DELIVER_HOURS, LinkSecretError, LOST_HOURS, makeLink, openKey, reissue, sealKey, spendLink, viewLink } from "../src/lib/licensing/key-link";
import { prisma } from "../src/lib/prisma";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
const secret = randomBytes(32).toString("base64");
process.env.KEY_LINK_SECRET = secret;
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
const app = apps.inziteaudio;
const device = (n: number) => n.toString(16).padStart(64, "0"), nonce = "abcdefghijklmnop";
const start = new Date("2027-01-01T10:00:00Z"), hours = (n: number) => new Date(start.getTime() + n * 3600_000);
const gone = { state: "gone" };

const sell = async () => {
  const { id, key } = await issue({ app: app.slug, email: "a@example.com" }, start);
  return { id, key: key! };
};
const rows = () => prisma.keyLink.findMany();

beforeEach(async () => {
  process.env.KEY_LINK_SECRET = secret;
  // Links and notices go with their licence.
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

test("a sealed key opens only with the same link and unchanged", () => {
  const sealed = sealKey("IA-AAAAA-BBBBB", "link-1");
  assert.match(sealed, /^[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(sealed, /AAAAA/);
  assert.notEqual(sealKey("IA-AAAAA-BBBBB", "link-1"), sealed);
  assert.equal(openKey(sealed, "link-1"), "IA-AAAAA-BBBBB");
  assert.throws(() => openKey(sealed, "link-2"));
  const bytes = Buffer.from(sealed, "base64url");
  // In the IV, the tag and the ciphertext.
  for (const at of [0, 12, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed[at] ^= 1;
    assert.throws(() => openKey(changed.toString("base64url"), "link-1"));
  }
  assert.throws(() => openKey(bytes.subarray(0, 20).toString("base64url"), "link-1"));
});

test("the secret must be there and be 32 bytes", () => {
  delete process.env.KEY_LINK_SECRET;
  assert.throws(() => sealKey("k", "l"), { message: "KEY_LINK_SECRET is not set" });
  for (const bad of [randomBytes(31).toString("base64"), randomBytes(33).toString("base64"), `${secret}!`, "not base64 at all"]) {
    process.env.KEY_LINK_SECRET = bad;
    assert.throws(() => sealKey("k", "l"), { message: "KEY_LINK_SECRET must be 32 bytes in base64" });
  }
});

test("a delivery link shows the key once", async () => {
  const { id, key } = await sell();
  await assert.rejects(makeLink(id, "deliver"), /needs the key/);
  const token = await makeLink(id, "deliver", key, start);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const [made] = await rows();
  assert.equal(made.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(made).includes(token) && !JSON.stringify(made).includes(key));
  assert.equal(made.expiresAt.getTime(), hours(DELIVER_HOURS).getTime());

  assert.deepEqual(await viewLink(token, hours(1)), { state: "ready", purpose: "deliver", appName: app.name, keyEnd: tidyKey(key).slice(-5) });
  assert.deepEqual(await rows(), [made]);
  assert.deepEqual(await spendLink(token, hours(1)), { key, licenceId: id, oldKeyEnd: null });
  const [used] = await rows();
  assert.equal(used.keyCipher, null);
  assert.equal(used.usedAt?.getTime(), hours(1).getTime());
  assert.equal(await spendLink(token, hours(1)), null);
  assert.deepEqual(await viewLink(token, hours(1)), gone);
});

test("unknown and expired links are gone", async () => {
  const { id, key } = await sell();
  assert.deepEqual(await viewLink("nothing", start), gone);
  assert.equal(await spendLink("nothing", start), null);
  const token = await makeLink(id, "deliver", key, start);
  assert.equal((await viewLink(token, hours(DELIVER_HOURS - 1))).state, "ready");
  assert.deepEqual(await viewLink(token, hours(DELIVER_HOURS)), gone);
  assert.equal(await spendLink(token, hours(DELIVER_HOURS)), null);
  const lost = await makeLink(id, "lost", undefined, start);
  assert.deepEqual(await viewLink(lost, hours(LOST_HOURS)), gone);
  assert.equal(await spendLink(lost, hours(LOST_HOURS)), null);
  assert.deepEqual((await rows()).map((r) => r.usedAt), [null, null]);
});

test("a lost-key link makes a new key, stops the old one and frees every computer", async () => {
  const { id, key } = await sell();
  assert.ok("pass" in (await check({ app, device: device(1), nonce, key }, start)));
  assert.ok("pass" in (await check({ app, device: device(2), nonce, key }, start)));
  const token = await makeLink(id, "lost", undefined, start);
  assert.equal((await rows())[0].keyCipher, null);
  assert.deepEqual(await viewLink(token, start), { state: "ready", purpose: "lost", appName: app.name, keyEnd: tidyKey(key).slice(-5) });
  const used = await spendLink(token, start);
  assert.ok(used);
  assert.notEqual(used.key, key);
  assert.deepEqual([used.licenceId, used.oldKeyEnd], [id, tidyKey(key).slice(-5)]);
  assert.equal(await prisma.activation.count(), 0);
  assert.deepEqual(await check({ app, device: device(1), nonce, key }, start), { problem: "unknown-key" });
  assert.ok("pass" in (await check({ app, device: device(3), nonce, key: used.key }, start)));
  assert.equal(await spendLink(token, start), null);
});

test("a lost-key link works for an hour", async () => {
  const { id } = await sell();
  const token = await makeLink(id, "lost", undefined, start);
  assert.equal((await rows())[0].expiresAt.getTime(), hours(1).getTime());
  const justBefore = new Date(hours(LOST_HOURS).getTime() - 1);
  assert.equal((await viewLink(token, justBefore)).state, "ready");
  assert.ok(await spendLink(token, justBefore));
});

test("a reissue ends the licence's earlier links, and no one else's", async () => {
  const { id, key } = await sell(), other = await sell();
  const delivery = await makeLink(id, "deliver", key, start), lost = await makeLink(id, "lost", undefined, start);
  const theirs = await makeLink(other.id, "deliver", other.key, start);
  await reissue(id, hours(0.5));
  for (const token of [delivery, lost]) {
    assert.deepEqual(await viewLink(token, hours(0.5)), gone);
    assert.equal(await spendLink(token, hours(0.5)), null);
  }
  const ended = await prisma.keyLink.findMany({ where: { licenceId: id } });
  assert.deepEqual(ended.map((r) => [r.keyCipher, r.usedAt?.getTime()]), [[null, hours(0.5).getTime()], [null, hours(0.5).getTime()]]);
  assert.equal((await spendLink(theirs, hours(0.5)))?.key, other.key);
});

test("using a lost-key link ends the licence's other links", async () => {
  const { id, key } = await sell();
  const delivery = await makeLink(id, "deliver", key, start);
  const first = await makeLink(id, "lost", undefined, start), second = await makeLink(id, "lost", undefined, start);
  assert.ok(await spendLink(first, start));
  for (const token of [delivery, second]) {
    assert.deepEqual(await viewLink(token, start), gone);
    assert.equal(await spendLink(token, start), null);
  }
});

test("a delivery link without its key gives nothing", async () => {
  const { id, key } = await sell();
  const token = await makeLink(id, "deliver", key, start);
  await prisma.keyLink.updateMany({ data: { keyCipher: null } });
  assert.equal(await spendLink(token, start), null);
});

test("reissue gives the old key's end", async () => {
  const { id, key } = await sell();
  await check({ app, device: device(1), nonce, key }, start);
  const fresh = await reissue(id);
  assert.equal(fresh.oldKeyEnd, tidyKey(key).slice(-5));
  const licence = await prisma.licence.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([licence.keyHash, licence.keyEnd], [hashKey(fresh.key), tidyKey(fresh.key).slice(-5)]);
  assert.equal(await prisma.activation.count(), 0);
});

test("a reissue can make the new key's link in the same change, or make no change", async () => {
  const { id, key } = await sell();
  delete process.env.KEY_LINK_SECRET;
  await assert.rejects(reissue(id, start, true), LinkSecretError);
  assert.equal((await prisma.licence.findUniqueOrThrow({ where: { id } })).keyHash, hashKey(key));
  process.env.KEY_LINK_SECRET = secret;
  const made = await reissue(id, start, true);
  assert.equal((await spendLink(made.token!, start))?.key, made.key);
});

test("a revoked licence's links are gone and not used up", async () => {
  const { id, key } = await sell();
  const tokens = [await makeLink(id, "deliver", key, start), await makeLink(id, "lost", undefined, start)];
  await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  for (const token of tokens) {
    assert.deepEqual(await viewLink(token, start), gone);
    assert.equal(await spendLink(token, start), null);
  }
  assert.deepEqual((await rows()).map((r) => r.usedAt), [null, null]);
  assert.equal((await prisma.licence.findUniqueOrThrow({ where: { id } })).keyHash, hashKey(key));
});

test("a link used twice at once works once", async () => {
  for (const purpose of ["deliver", "lost"] as const) {
    const { id, key } = await sell();
    const token = await makeLink(id, purpose, key, start);
    const both = await Promise.all([spendLink(token, start), spendLink(token, start)]);
    assert.equal(both.filter(Boolean).length, 1, purpose);
  }
});

test("a link that can't be opened is not used up", async () => {
  const { id, key } = await sell();
  const token = await makeLink(id, "deliver", key, start);
  process.env.KEY_LINK_SECRET = randomBytes(32).toString("base64");
  await assert.rejects(spendLink(token, start));
  process.env.KEY_LINK_SECRET = secret;
  assert.equal((await spendLink(token, start))?.key, key);
});

test("a computer asking with the old key while it is replaced gets nothing", async () => {
  const { id, key } = await sell();
  let asked: ReturnType<typeof check> | undefined;
  await prisma.$transaction(async (db) => {
    await db.licence.update({ where: { id }, data: { keyHash: hashKey("another") } });
    // It finds the licence by the old key, then waits for this change.
    asked = check({ app, device: device(1), nonce, key }, start);
    await new Promise((done) => setTimeout(done, 300));
  });
  assert.deepEqual(await asked, { problem: "unknown-key" });
  assert.equal(await prisma.activation.count(), 0);
});

test("links and notices go with their licence", async () => {
  const { id, key } = await sell();
  await makeLink(id, "deliver", key, start);
  await prisma.licenceNotice.create({ data: { licenceId: id, kind: "revoked", keyEnd: "ABCDE" } });
  await prisma.licence.delete({ where: { id } });
  assert.deepEqual([await prisma.keyLink.count(), await prisma.licenceNotice.count()], [0, 0]);
});
