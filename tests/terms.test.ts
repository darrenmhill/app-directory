import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";

import { apps, length, priceText } from "../src/lib/apps";
import { setTerms, withTerms } from "../src/lib/apps/terms";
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
  assert.deepEqual(await withTerms(app), app);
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
