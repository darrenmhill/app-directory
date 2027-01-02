import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";

import { apps, length, priceText } from "../src/lib/apps";
import { lengthenTrials, setTerms, withTerms } from "../src/lib/apps/terms";
import { check, issue } from "../src/lib/licensing";
import { prisma } from "../src/lib/prisma";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
const app = apps.inziteaudio, start = new Date("2027-01-01T10:00:00Z"), DAY = 86400_000;

beforeEach(async () => {
  await prisma.appTerms.deleteMany();
  await prisma.licence.deleteMany();
  await prisma.trial.deleteMany();
});
after(() => prisma.$disconnect());

test("an app has the terms it came with until others are set", async () => {
  assert.deepEqual(await withTerms(app), { ...app, renewalPrice: "bought" });
  await setTerms(app.slug, { pricePence: 1450, trialDays: 14, licenceDays: 30, maxDevices: 3 });
  const now = await withTerms(app);
  assert.deepEqual([now.pricePence, now.trialDays, now.licenceDays, now.maxDevices, now.name], [1450, 14, 30, 3, "InziteAudio"]);
});

test("new trials and licences follow the terms, and old ones stay as they were", async () => {
  const old = await issue({ app: app.slug, email: "a@example.com" }, start);
  await setTerms(app.slug, { pricePence: null, trialDays: 14, licenceDays: 30, maxDevices: 3 });
  const { id } = await issue({ app: app.slug, email: "b@example.com" }, start);
  const licence = await prisma.licence.findUniqueOrThrow({ where: { id } }), before = await prisma.licence.findUniqueOrThrow({ where: { id: old.id } });
  assert.deepEqual([(licence.expiresAt.getTime() - start.getTime()) / DAY, licence.maxDevices], [30, 3]);
  assert.deepEqual([(before.expiresAt.getTime() - start.getTime()) / DAY, before.maxDevices], [365, 2]);
  await check({ app: await withTerms(app), device: "1".repeat(64), nonce: "abcdefghijklmnop" }, start);
  assert.equal((await prisma.trial.findFirstOrThrow()).endsAt.getTime(), start.getTime() + 14 * DAY);
});

test("prices and lengths read as people say them", () => {
  assert.deepEqual([999, 1000, 5, null].map(priceText), ["£9.99", "£10", "£0.05", null]);
  assert.deepEqual([365, 7, 1, 30, 730].map(length), ["a year", "7 days", "a day", "30 days", "2 years"]);
});

test("longer trials can also go to those already running, counted from their first day", async () => {
  const now = new Date("2027-02-10T12:00:00Z"), at = (day: number) => new Date(Date.UTC(2027, 1, day, 9));
  const add = (device: string, startedAt: Date, endsAt: Date, of = app.slug) => prisma.trial.create({ data: { app: of, device, startedAt, endsAt } });
  await add("running", at(8), at(15));
  await add("over", at(1), at(8));
  await add("longer already", at(9), at(28));
  await add("of another app", at(8), at(15), "another");
  const end = async (device: string) => (await prisma.trial.findFirstOrThrow({ where: { device } })).endsAt;

  assert.equal(await lengthenTrials(app.slug, 14, now), 1);
  assert.deepEqual(await end("running"), at(22));
  assert.deepEqual(await end("over"), at(8), "a trial that is over stays over");
  assert.deepEqual(await end("longer already"), at(28));
  assert.deepEqual(await end("of another app"), at(15));
  assert.equal(await lengthenTrials(app.slug, 14, now), 0, "saving again adds nothing");
  assert.equal(await lengthenTrials(app.slug, 3, now), 0);
  assert.deepEqual(await end("running"), at(22), "never made shorter");
});

test("a Mac whose old trial runs out gets the longer one when it asks", async () => {
  const start = new Date("2027-02-01T12:00:00Z"), later = (days: number) => new Date(start.getTime() + days * 24 * 3600_000);
  const q = { app: { ...app, trialDays: 7 }, device: "2".repeat(64), nonce: "abcdefghijklmnop" };
  await check(q, start);
  await lengthenTrials(app.slug, 14, later(3));
  const isTrial = async (day: number) => "pass" in (await check(q, later(day)));
  assert.equal(await isTrial(7), true);
  assert.equal(await isTrial(14), false);
});
