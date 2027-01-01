import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

import { apps, findApp, findLicenceApp, licenceApps } from "../src/lib/apps";
import { setTerms } from "../src/lib/apps/terms";
import { issue } from "../src/lib/licensing";
import { startCheckout } from "../src/lib/payments/checkout";
import { ensurePlanProducts } from "../src/lib/plans/products";
import { findPlan, isSelfService, listPlans, liveSubscription, planSettings, priceFor } from "../src/lib/plans/plans";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

beforeEach(async () => {
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
  await prisma.appTerms.deleteMany({ where: { app: "pecc" } });
});
after(() => prisma.$disconnect());

const plan = (tier: string, more: object = {}) => ({ app: "pecc", tier, name: tier, includedUsers: 1, sortOrder: 1, ...more });

test("PE-CC is a plan app, which licences know nothing of", async () => {
  assert.deepEqual([apps.pecc.kind, apps.pecc.path, apps.pecc.keyPrefix, apps.pecc.pricePence, apps.inziteaudio.kind], ["plan", "/pecc", "", null, "licence"]);
  assert.equal(findApp("pecc"), apps.pecc);
  assert.equal(findLicenceApp("pecc"), undefined);
  assert.equal(findLicenceApp("inziteaudio"), apps.inziteaudio);
  assert.deepEqual(licenceApps().map((a) => a.slug), ["inziteaudio"]);
  await assert.rejects(issue({ app: "pecc", email: "a@example.com" }), /no such app/);
});

test("a plan app can't be bought as a licence, whatever terms are stored for it", async () => {
  process.env.KEY_LINK_SECRET ??= Buffer.alloc(32, 1).toString("base64");
  await setTerms("pecc", { pricePence: 999, trialDays: 7, licenceDays: 365, maxDevices: 1 });
  const request = new Request("https://apps.inzite.com/api/apps/pecc/checkout", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "consent=yes" });
  assert.equal((await startCheckout(request, "pecc", null, new SlidingLimit(10, 1000))).status, 404);
});

test("settings are 5 self-service users and no trial until they are changed", async () => {
  assert.deepEqual(await planSettings("pecc"), { selfServeMaxUsers: 5, trialDays: 0 });
  await prisma.planApp.create({ data: { app: "pecc", selfServeMaxUsers: 10, trialDays: 14 } });
  assert.deepEqual(await planSettings("pecc"), { selfServeMaxUsers: 10, trialDays: 14 });
});

test("an app's plans are listed in order and found by tier", async () => {
  await prisma.plan.createMany({ data: [plan("team", { sortOrder: 2 }), plan("solo"), plan("other", { app: "another" })] });
  assert.deepEqual((await listPlans("pecc")).map((p) => p.tier), ["solo", "team"]);
  assert.equal((await findPlan("pecc", "team"))?.name, "team");
  assert.equal(await findPlan("pecc", "other"), null);
});

test("only a plan whose most users is within the limit is self-service", async () => {
  const settings = { selfServeMaxUsers: 5, trialDays: 0 };
  const of = (maxUsers: number | null) => prisma.plan.create({ data: plan(`t${maxUsers}`, { maxUsers }) });
  assert.equal(isSelfService(await of(5), settings), true);
  assert.equal(isSelfService(await of(6), settings), false);
  assert.equal(isSelfService(await of(null), settings), false);
});

test("a price is for one interval, and only one that is offered", async () => {
  const p = await prisma.plan.create({ data: plan("solo", { monthlyPence: 2000, extraUserMonthlyPence: 500, extraUserYearlyPence: 5000 }) });
  assert.deepEqual(priceFor(p, "month"), { basePence: 2000, extraPence: 500 });
  assert.equal(priceFor(p, "year"), null);
  assert.deepEqual(priceFor({ ...p, extraUserMonthlyPence: null }, "month"), { basePence: 2000, extraPence: null });
  assert.deepEqual(priceFor({ ...p, yearlyPence: 20000 }, "year"), { basePence: 20000, extraPence: 5000 });
});

test("the live subscription is the one that hasn't ended", async () => {
  const row = (id: string, status: string, account = "org1") => ({
    app: "pecc", account, email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: id,
    tier: "solo", interval: "month", status, currentPeriodEnd: new Date("2027-02-01T00:00:00Z"),
  });
  await prisma.planSubscription.createMany({ data: [row("sub_old", "ended"), row("sub_other", "active", "org2")] });
  assert.equal(await liveSubscription("pecc", "org1"), null);
  await prisma.planSubscription.create({ data: row("sub_new", "past_due") });
  const live = await liveSubscription("pecc", "org1");
  assert.deepEqual([live?.stripeSubscriptionId, live?.extraSeats, live?.version], ["sub_new", 0, 1]);
  assert.equal(await liveSubscription("another", "org1"), null);
});

test("a plan's Stripe products are made once, the extra-user one once per app", async () => {
  const made: [string, Record<string, string>][] = [];
  const api = fakeStripe({ createProduct: async (name, metadata) => (made.push([name, metadata]), `prod_${made.length}`) });
  const team = await prisma.plan.create({ data: plan("team", { name: "Team", extraUserMonthlyPence: 500 }) });
  const solo = await prisma.plan.create({ data: plan("solo", { name: "Solo" }) });

  assert.deepEqual(await ensurePlanProducts("pecc", team, api), { baseProductId: "prod_1", extraProductId: "prod_2" });
  assert.deepEqual(await ensurePlanProducts("pecc", team, api), { baseProductId: "prod_1", extraProductId: "prod_2" });
  // A plan that takes no extra users has no extra product.
  assert.deepEqual(await ensurePlanProducts("pecc", solo, api), { baseProductId: "prod_3", extraProductId: null });
  assert.deepEqual(made, [
    ["PE-CC Team", { app: "pecc", tier: "team", role: "base" }],
    ["PE-CC extra user", { app: "pecc", role: "extra" }],
    ["PE-CC Solo", { app: "pecc", tier: "solo", role: "base" }],
  ]);
  assert.equal((await prisma.plan.findUniqueOrThrow({ where: { id: team.id } })).stripeProductId, "prod_1");
  assert.equal((await prisma.planApp.findUniqueOrThrow({ where: { app: "pecc" } })).extraProductId, "prod_2");
  // Settings that were never changed keep their defaults.
  assert.deepEqual(await planSettings("pecc"), { selfServeMaxUsers: 5, trialDays: 0 });
});

test("two callers at once end up with the same products", async () => {
  let made = 0;
  const api = fakeStripe({ createProduct: async () => `prod_${++made}` });
  const team = await prisma.plan.create({ data: plan("team", { name: "Team", extraUserYearlyPence: 5000 }) });
  const [a, b] = await Promise.all([ensurePlanProducts("pecc", team, api), ensurePlanProducts("pecc", team, api)]);
  assert.deepEqual(a, b);
  assert.deepEqual(await ensurePlanProducts("pecc", team, api), a);
});
