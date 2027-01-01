import assert from "node:assert/strict";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import Stripe from "stripe";

import type { Plan } from "../src/generated/prisma/client";
import { signingKey } from "../src/lib/licensing/pass";
import type { PlanItems, PlanScheduleFacts, PlanSubscriptionFacts, StripeApi } from "../src/lib/payments/stripe";
import { askPlanChange, askPlanPortal, askPlanSeats, classify } from "../src/lib/plans/change";
import { askPlanState, publicPlans } from "../src/lib/plans/read";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

const SECRET = "s3cret-for-the-plan-api", ORIGIN = "https://app.example.com";
const periodEnd = new Date("2028-01-01T00:00:00Z");

const plans = [
  { app: "pecc", tier: "solo", name: "Solo", includedUsers: 1, maxUsers: 1, sortOrder: 0, isOnSale: true, monthlyPence: 1000, yearlyPence: 10000, extraUserMonthlyPence: null, extraUserYearlyPence: null },
  { app: "pecc", tier: "team", name: "Team", includedUsers: 2, maxUsers: 5, sortOrder: 1, isOnSale: true, monthlyPence: 2000, yearlyPence: 20000, extraUserMonthlyPence: 500, extraUserYearlyPence: 5000 },
  { app: "pecc", tier: "pro", name: "Pro", includedUsers: 3, maxUsers: 5, sortOrder: 2, isOnSale: true, monthlyPence: 3000, yearlyPence: 30000, extraUserMonthlyPence: 400, extraUserYearlyPence: 4000 },
  { app: "pecc", tier: "big", name: "Big", includedUsers: 10, maxUsers: null, sortOrder: 3, isOnSale: true, monthlyPence: 9000, yearlyPence: 90000, extraUserMonthlyPence: null, extraUserYearlyPence: null },
  { app: "pecc", tier: "old", name: "Old", includedUsers: 2, maxUsers: 5, sortOrder: 4, isOnSale: false, monthlyPence: 2500, yearlyPence: null, extraUserMonthlyPence: null, extraUserYearlyPence: null },
];

async function empty() {
  await prisma.planNotice.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
}
beforeEach(async () => {
  process.env.PLAN_SECRET_PECC = SECRET;
  process.env.PLAN_APP_ORIGIN_PECC = ORIGIN;
  await empty();
  await prisma.plan.createMany({ data: plans });
});
after(async () => {
  await empty();
  await prisma.$disconnect();
});

const planOf = (tier: string) => ({ ...plans.find((p) => p.tier === tier)!, id: tier, stripeProductId: null }) as unknown as Plan;

// classify: pure, each part on its own

test("a higher tier, yearly and more seats are now; a lower tier, monthly and fewer seats wait for the period's end", () => {
  const at = (tier: string, interval: "month" | "year", extraSeats: number) => ({ plan: planOf(tier), interval, extraSeats });
  const rows: [string, ReturnType<typeof at>, ReturnType<typeof at>, object | null, object | null][] = [
    ["tier up", at("team", "month", 0), at("pro", "month", 0), { plan: planOf("pro") }, null],
    ["tier down", at("team", "month", 0), at("solo", "month", 0), null, { plan: planOf("solo") }],
    ["month to year", at("team", "month", 0), at("team", "year", 0), { interval: "year" }, null],
    ["year to month", at("team", "year", 0), at("team", "month", 0), null, { interval: "month" }],
    ["seats up", at("team", "month", 1), at("team", "month", 3), { extraSeats: 3 }, null],
    ["seats down", at("team", "month", 3), at("team", "month", 1), null, { extraSeats: 1 }],
    ["tier up and year to month", at("team", "year", 0), at("pro", "month", 0), { plan: planOf("pro") }, { interval: "month" }],
    ["tier down and seats up", at("pro", "month", 0), at("team", "month", 2), { extraSeats: 2 }, { plan: planOf("team") }],
    ["nothing", at("team", "month", 1), at("team", "month", 1), null, null],
  ];
  for (const [name, current, next, now, atPeriodEnd] of rows) {
    assert.deepEqual(classify(current, next), { now, atPeriodEnd }, name);
  }
});

// The endpoints

interface Seen { name: string; args: unknown[] }

/** Stripe with a subscription as given, noting what it is asked to do. */
function stripe(sub: Partial<PlanSubscriptionFacts> = {}, pending: PlanScheduleFacts | null = null, overrides: Partial<StripeApi> = {}) {
  const seen: Seen[] = [];
  const note = <A extends unknown[], R>(name: string, answer: (...args: A) => Promise<R>) => (...args: A) => (seen.push({ name, args }), answer(...args));
  const facts: PlanSubscriptionFacts = {
    id: "sub_1", customerId: "cus_1", app: "pecc", kind: "plan", account: "org_1", email: "a@example.com",
    status: "active", tier: "team", interval: "month", extraSeats: 1, periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd, scheduleId: pending ? "sched_1" : null, created: new Date("2027-01-01T00:00:00Z"), ...sub,
  };
  const api = fakeStripe({
    planSubscription: async () => facts,
    planSchedule: async () => pending,
    updatePlanNow: note("updatePlanNow", async () => {}),
    schedulePlanChange: note("schedulePlanChange", async () => {}),
    releasePlanSchedule: note("releasePlanSchedule", async () => {}),
    portal: note("portal", async (...args: [string, string]) => (void args, "https://billing.stripe.com/p/session/test_1")),
    ...overrides,
  });
  return { api, seen, changes: () => seen.filter((s) => s.name !== "portal").map((s) => s.name) };
}

const subscription = (extra: object = {}) =>
  prisma.planSubscription.create({
    data: {
      app: "pecc", account: "org_1", email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1",
      tier: "team", interval: "month", extraSeats: 1, status: "active", currentPeriodEnd: periodEnd, version: 3, ...extra,
    },
  });

const request = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://apps.inzite.com/api/apps/pecc/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}`, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const limit = () => new SlidingLimit(60, 60_000);
const answer = async (response: Response) => [response.status, await response.json()];
const refused = (status: number, error: string) => [status, { error }];
const accepted = [202, { accepted: true }];

const change = async (body: object, api: StripeApi = stripe().api) => answer(await askPlanChange(request("plan-change", { account: "org_1", ...body }), "pecc", api, limit()));
const seats = async (extraSeats: unknown, api: StripeApi = stripe().api) => answer(await askPlanSeats(request("plan-seats", { account: "org_1", extraSeats }), "pecc", api, limit()));

const products = async () => {
  const [team, pro, solo] = await Promise.all(["team", "pro", "solo"].map((tier) => prisma.plan.findUniqueOrThrow({ where: { app_tier: { app: "pecc", tier } } })));
  return { team: team.stripeProductId, pro: pro.stripeProductId, solo: solo.stripeProductId, extra: (await prisma.planApp.findUnique({ where: { app: "pecc" } }))?.extraProductId };
};
const meta = (tier: string) => ({ app: "pecc", kind: "plan", account: "org_1", tier });

test("the plan API's authentication applies to each endpoint", async () => {
  const wrong = { authorization: "Bearer nope" };
  assert.deepEqual(await answer(await askPlanChange(request("plan-change", {}, wrong), "pecc", stripe().api, limit())), refused(401, "unauthorized"));
  assert.deepEqual(await answer(await askPlanSeats(request("plan-seats", {}, wrong), "pecc", stripe().api, limit())), refused(401, "unauthorized"));
  assert.deepEqual(await answer(await askPlanPortal(request("plan-portal", {}, wrong), "pecc", stripe().api, limit())), refused(401, "unauthorized"));
  assert.deepEqual(await answer(await askPlanChange(request("plan-change", {}), "inziteaudio", stripe().api, limit())), refused(404, "not_found"));
  assert.deepEqual(await answer(await askPlanChange(request("plan-change", {}), "pecc", null, limit())), refused(503, "not_on_sale"));
});

test("a request that doesn't say what it wants is refused", async () => {
  await subscription();
  for (const body of [{ tier: "pro" }, { tier: "pro", interval: "week" }, { tier: "pro", interval: "month", account: "bad account" }]) {
    assert.deepEqual(await change(body), refused(400, "bad_request"));
  }
  for (const extra of [-1, 1.5, "2", null]) assert.deepEqual(await seats(extra), refused(400, "bad_request"));
  assert.deepEqual(await answer(await askPlanChange(request("plan-change", "{not json"), "pecc", stripe().api, limit())), refused(400, "bad_request"));
});

test("without a subscription there is nothing to change, and an ended one can't be changed", async () => {
  const { api, changes } = stripe();
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(404, "none"));
  await subscription({ status: "ended" });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(409, "ended"));
  assert.deepEqual(await seats(2, api), refused(409, "ended"));

  // Stripe knows first: the webhook hasn't stored it yet.
  await prisma.planSubscription.updateMany({ data: { status: "active" } });
  const ended = stripe({ status: "ended" });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, ended.api), refused(409, "ended"));
  assert.deepEqual([...changes(), ...ended.changes()], []);
});

test("an upgrade is made at once, with the seats it has, and nothing is stored", async () => {
  await subscription();
  const before = await prisma.planSubscription.findFirstOrThrow();
  const { api, seen } = stripe();
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), accepted);
  const ids = await products();
  const items: PlanItems = { base: { productId: ids.pro!, unitAmount: 3000, interval: "month" }, extra: { productId: ids.extra!, unitAmount: 400, interval: "month", quantity: 1 } };
  assert.deepEqual(seen, [{ name: "updatePlanNow", args: ["sub_1", items, meta("pro")] }]);
  // The webhook is the only writer: the answer and the row wait for it.
  assert.deepEqual(await prisma.planSubscription.findFirstOrThrow(), before);
  assert.equal(await prisma.planNotice.count(), 0);
});

test("monthly to yearly is at once, at the yearly prices", async () => {
  await subscription();
  const { api, seen } = stripe();
  assert.deepEqual(await change({ tier: "team", interval: "year" }, api), accepted);
  const ids = await products();
  assert.deepEqual(seen, [{
    name: "updatePlanNow",
    args: ["sub_1", { base: { productId: ids.team!, unitAmount: 20000, interval: "year" }, extra: { productId: ids.extra!, unitAmount: 5000, interval: "year", quantity: 1 } }, meta("team")],
  }]);
});

test("a downgrade waits for the end of the paid period", async () => {
  await subscription({ extraSeats: 0 });
  const { api, seen } = stripe({ extraSeats: 0 });
  assert.deepEqual(await change({ tier: "solo", interval: "month" }, api), accepted);
  const ids = await products();
  assert.deepEqual(seen, [{ name: "schedulePlanChange", args: ["sub_1", { base: { productId: ids.solo!, unitAmount: 1000, interval: "month" } }, meta("solo"), periodEnd] }]);
});

test("tier up and yearly to monthly: the tier now, the interval at the period's end", async () => {
  await subscription({ interval: "year" });
  const { api, seen } = stripe({ interval: "year" });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), accepted);
  const ids = await products();
  const at = (interval: "month" | "year", base: number, extra: number): PlanItems => ({
    base: { productId: ids.pro!, unitAmount: base, interval }, extra: { productId: ids.extra!, unitAmount: extra, interval, quantity: 1 },
  });
  assert.deepEqual(seen, [
    { name: "updatePlanNow", args: ["sub_1", at("year", 30000, 4000), meta("pro")] },
    { name: "schedulePlanChange", args: ["sub_1", at("month", 3000, 400), meta("pro"), periodEnd] },
  ]);
});

test("the same plan again cancels a change that is waiting, and without one does nothing", async () => {
  await subscription({ pendingTier: "solo", pendingFrom: periodEnd });
  const waiting = stripe({}, { tier: "solo", interval: "month", extraSeats: 1, from: periodEnd });
  assert.deepEqual(await change({ tier: "team", interval: "month" }, waiting.api), accepted);
  assert.deepEqual(waiting.seen, [{ name: "releasePlanSchedule", args: ["sched_1"] }]);

  const none = stripe();
  assert.deepEqual(await change({ tier: "team", interval: "month" }, none.api), accepted);
  assert.deepEqual(none.seen, []);
});

test("a waiting seat reduction still waits after a tier upgrade", async () => {
  await subscription({ extraSeats: 2, pendingExtraSeats: 0, pendingFrom: periodEnd });
  const { api, seen } = stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), accepted);
  const ids = await products();
  const base = { productId: ids.pro!, unitAmount: 3000, interval: "month" as const };
  // The old schedule holds the old tier's prices, so it is released and made again.
  assert.deepEqual(seen, [
    { name: "releasePlanSchedule", args: ["sched_1"] },
    { name: "updatePlanNow", args: ["sub_1", { base, extra: { productId: ids.extra!, unitAmount: 400, interval: "month", quantity: 2 } }, meta("pro")] },
    { name: "schedulePlanChange", args: ["sub_1", { base }, meta("pro"), periodEnd] },
  ]);
});

test("an upgrade that makes the waiting change pointless releases it", async () => {
  await subscription({ pendingTier: "solo", pendingFrom: periodEnd, extraSeats: 0 });
  const { api, seen } = stripe({ extraSeats: 0 }, { tier: "solo", interval: "month", extraSeats: 0, from: periodEnd });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), accepted);
  assert.deepEqual(seen.map((s) => s.name), ["releasePlanSchedule", "updatePlanNow"]);
});

test("while a payment is owed nothing is added: that would credit time nobody paid for", async () => {
  await subscription({ status: "past_due" });
  const waiting: PlanScheduleFacts = { tier: "team", interval: "month", extraSeats: 0, from: periodEnd };
  const { api, changes } = stripe({ status: "past_due" }, waiting);
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(402, "payment_failed"));
  assert.deepEqual(await change({ tier: "team", interval: "year" }, api), refused(402, "payment_failed"));
  assert.deepEqual(changes(), [], "the change that waits is left alone");
});

test("a subscription that is being cancelled never gets a change that would renew it", async () => {
  await subscription({ status: "cancelling" });
  const { api, changes } = stripe({ status: "cancelling" });
  assert.deepEqual(await change({ tier: "solo", interval: "month" }, api), refused(409, "cancelling"));
  // Part now, part later: none of it
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, stripe({ status: "cancelling", interval: "year" }).api), refused(409, "cancelling"));
  assert.deepEqual(changes(), []);
});

test("a card that can't pay for an upgrade is told, and the waiting change is put back", async () => {
  await subscription({ extraSeats: 2, pendingExtraSeats: 0, pendingFrom: periodEnd });
  const declined = new Stripe.errors.StripeCardError({ type: "card_error", code: "card_declined", message: "declined" });
  const { api, seen } = stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd }, {
    updatePlanNow: async () => { throw declined; },
  });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(402, "payment_failed"));
  const ids = await products();
  assert.deepEqual(seen, [
    { name: "releasePlanSchedule", args: ["sched_1"] },
    { name: "schedulePlanChange", args: ["sub_1", { base: { productId: ids.team!, unitAmount: 2000, interval: "month" } }, meta("team"), periodEnd] },
  ]);
});

test("a Stripe failure answers unavailable", async () => {
  await subscription();
  const { api } = stripe({}, null, { updatePlanNow: async () => { throw new Stripe.errors.StripeConnectionError({ message: "offline" } as never); } });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(502, "unavailable"));
});

test("a plan that isn't on sale, by that interval, or is Contact us, is refused", async () => {
  await subscription();
  const { api, changes } = stripe();
  assert.deepEqual(await change({ tier: "nothing", interval: "month" }, api), refused(404, "no_such_plan"));
  assert.deepEqual(await change({ tier: "old", interval: "month" }, api), refused(404, "no_such_plan"));
  assert.deepEqual(await change({ tier: "big", interval: "month" }, api), refused(403, "contact_us"));
  // Solo takes no extra users, and the subscription has one.
  assert.deepEqual(await change({ tier: "solo", interval: "month" }, api), refused(403, "contact_us"));
  assert.deepEqual(changes(), []);
});

test("a tier no longer on sale can still have its seats changed", async () => {
  await prisma.plan.update({ where: { app_tier: { app: "pecc", tier: "team" } }, data: { isOnSale: false } });
  await subscription();
  const { api, seen } = stripe();
  assert.deepEqual(await seats(2, api), accepted);
  assert.deepEqual(seen.map((s) => s.name), ["updatePlanNow"]);
});

test("more seats are added at once, fewer wait, and more than the plan's users is Contact us", async () => {
  await subscription({ extraSeats: 1 });
  const more = stripe();
  assert.deepEqual(await seats(3, more.api), accepted);
  // The products are made on first use.
  const ids = await products();
  const base = { productId: ids.team!, unitAmount: 2000, interval: "month" as const };
  const extra = (quantity: number) => ({ productId: ids.extra!, unitAmount: 500, interval: "month" as const, quantity });
  assert.deepEqual(more.seen, [{ name: "updatePlanNow", args: ["sub_1", { base, extra: extra(3) }, meta("team")] }]);

  const fewer = stripe();
  assert.deepEqual(await seats(0, fewer.api), accepted);
  assert.deepEqual(fewer.seen, [{ name: "schedulePlanChange", args: ["sub_1", { base }, meta("team"), periodEnd] }]);

  const tooMany = stripe();
  assert.deepEqual(await seats(4, tooMany.api), refused(403, "contact_us"));
  assert.deepEqual(tooMany.seen, []);
});

test("seats keep a waiting tier change, and are counted against that tier", async () => {
  await subscription({ tier: "pro", extraSeats: 0, pendingTier: "team", pendingFrom: periodEnd });
  const pending = { tier: "team", interval: "month" as const, extraSeats: 0, from: periodEnd };
  const { api, seen } = stripe({ tier: "pro", extraSeats: 0 }, pending);
  assert.deepEqual(await seats(1, api), accepted);
  const ids = await products();
  assert.deepEqual(seen, [
    { name: "releasePlanSchedule", args: ["sched_1"] },
    { name: "updatePlanNow", args: ["sub_1", { base: { productId: ids.pro!, unitAmount: 3000, interval: "month" }, extra: { productId: ids.extra!, unitAmount: 400, interval: "month", quantity: 1 } }, meta("pro")] },
    { name: "schedulePlanChange", args: ["sub_1", { base: { productId: ids.team!, unitAmount: 2000, interval: "month" }, extra: { productId: ids.extra!, unitAmount: 500, interval: "month", quantity: 1 } }, meta("team"), periodEnd] },
  ]);

  // Waiting to move to Solo, which takes no extra users.
  const toSolo = stripe({ extraSeats: 0 }, { tier: "solo", interval: "month", extraSeats: 0, from: periodEnd });
  assert.deepEqual(await seats(1, toSolo.api), refused(403, "contact_us"));
});

test("the portal opens for the organisation's customer, and only returns to the app", async () => {
  const portal = async (body: object, api = stripe().api) => answer(await askPlanPortal(request("plan-portal", { account: "org_1", returnUrl: `${ORIGIN}/org/billing`, ...body }), "pecc", api, limit()));
  assert.deepEqual(await portal({}), refused(404, "none"));
  await subscription({ status: "ended" });
  const { api, seen } = stripe();
  assert.deepEqual(await portal({}, api), [200, { url: "https://billing.stripe.com/p/session/test_1" }]);
  assert.deepEqual(seen, [{ name: "portal", args: ["cus_1", `${ORIGIN}/org/billing`] }]);
  assert.deepEqual(await portal({ returnUrl: "https://elsewhere.example.com/" }), refused(400, "bad_return_url"));
  assert.deepEqual(await portal({ returnUrl: 5 }), refused(400, "bad_request"));
  const failing = stripe({}, null, { portal: async () => { throw new Error("Stripe is down"); } });
  assert.deepEqual(await portal({}, failing.api), refused(502, "unavailable"));
});

// Reading

const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://apps.inzite.com/api/apps/pecc/${path}`, { headers: { authorization: `Bearer ${SECRET}`, ...headers } });
const verifies = (body: string, signature: string) => verify(null, Buffer.from(body), createPublicKey(signingKey()), Buffer.from(signature, "base64url"));

test("the state is read signed, as notices are", async () => {
  const state = async (account = "org_1", headers = {}) => askPlanState(get(`plan?account=${account}`, headers), "pecc", limit());
  assert.deepEqual(await answer(await state()), refused(404, "none"));
  assert.deepEqual(await answer(await state("org_1", { authorization: "Bearer nope" })), refused(401, "unauthorized"));
  assert.deepEqual(await answer(await askPlanState(get("plan"), "pecc", limit())), refused(400, "bad_request"));

  await subscription({ extraSeats: 2, pendingTier: "solo", pendingExtraSeats: 0, pendingFrom: periodEnd });
  const response = await state();
  assert.equal(response.status, 200);
  const { state: body, signature } = await response.json();
  assert.ok(verifies(body, signature));
  const read = JSON.parse(body);
  assert.deepEqual({ ...read, issued: 0 }, {
    app: "pecc", account: "org_1", tier: "team", interval: "month", seats: 4, status: "active", currentPeriodEnd: periodEnd.getTime() / 1000,
    pendingTier: "solo", pendingInterval: null, pendingSeats: 1, pendingFrom: periodEnd.getTime() / 1000, version: 3, issued: 0,
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("after it ends, the newest subscription is read, never a second one", async () => {
  await subscription({ status: "ended", version: 2 });
  await subscription({ stripeSubscriptionId: "sub_2", status: "ended", version: 5, tier: "pro", duplicateOf: "x" });
  const { state: body } = await (await askPlanState(get("plan?account=org_1"), "pecc", limit())).json();
  assert.deepEqual([JSON.parse(body).version, JSON.parse(body).status], [2, "ended"]);
});

test("the plans on sale are public, before VAT", async () => {
  await prisma.planApp.create({ data: { app: "pecc", selfServeMaxUsers: 5, trialDays: 14 } });
  const response = await publicPlans(new Request("https://apps.inzite.com/api/apps/pecc/plans"), "pecc", limit());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  const body = await response.json();
  assert.equal(body.selfServeMaxUsers, 5);
  assert.equal(body.trialDays, 14);
  assert.deepEqual(body.plans.map((p: { tier: string }) => p.tier), ["solo", "team", "pro", "big"]);
  assert.deepEqual(body.plans[1], {
    tier: "team", name: "Team", includedUsers: 2, maxUsers: 5, monthlyPence: 2000, yearlyPence: 20000, extraUserMonthlyPence: 500, extraUserYearlyPence: 5000, selfService: true,
  });
  assert.equal(body.plans[3].selfService, false);

  assert.equal((await publicPlans(new Request("https://apps.inzite.com/api/apps/inziteaudio/plans"), "inziteaudio", limit())).status, 404);
  const one = new SlidingLimit(1, 60_000);
  const visitor = () => new Request("https://apps.inzite.com/api/apps/pecc/plans", { headers: { "x-real-ip": "203.0.113.9" } });
  assert.equal((await publicPlans(visitor(), "pecc", one)).status, 200);
  assert.deepEqual(await answer(await publicPlans(visitor(), "pecc", one)), refused(429, "busy"));
});

// Prices kept, and the period's end after an upgrade

const bought = { base: { productId: "prod_old", unitAmount: 1800 }, extra: { productId: "prod_old_extra", unitAmount: 450 } };

test("a seat change keeps what the subscription is billed at, even after the plan's price has changed", async () => {
  await subscription();
  const more = stripe({ prices: bought });
  assert.deepEqual(await seats(3, more.api), accepted);
  assert.deepEqual(more.seen, [{
    name: "updatePlanNow",
    args: ["sub_1", { base: { ...bought.base, interval: "month" }, extra: { ...bought.extra, interval: "month", quantity: 3 } }, meta("team")],
  }]);

  const fewer = stripe({ prices: bought });
  assert.deepEqual(await seats(0, fewer.api), accepted);
  assert.deepEqual(fewer.seen, [{ name: "schedulePlanChange", args: ["sub_1", { base: { ...bought.base, interval: "month" } }, meta("team"), periodEnd] }]);

  // The first extra seat on a subscription that had none is at the plan's price now.
  const first = stripe({ extraSeats: 0, prices: { base: bought.base, extra: null } });
  assert.deepEqual(await seats(1, first.api), accepted);
  const ids = await products();
  assert.deepEqual(first.seen[0].args[1], { base: { ...bought.base, interval: "month" }, extra: { productId: ids.extra!, unitAmount: 500, interval: "month", quantity: 1 } });
});

test("another tier or interval takes the plan's prices now, for both items", async () => {
  await subscription();
  const tier = stripe({ prices: bought });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, tier.api), accepted);
  const interval = stripe({ prices: bought });
  assert.deepEqual(await change({ tier: "team", interval: "year" }, interval.api), accepted);
  const ids = await products();
  assert.deepEqual(tier.seen[0].args[1], { base: { productId: ids.pro!, unitAmount: 3000, interval: "month" }, extra: { productId: ids.extra!, unitAmount: 400, interval: "month", quantity: 1 } });
  assert.deepEqual(interval.seen[0].args[1], { base: { productId: ids.team!, unitAmount: 20000, interval: "year" }, extra: { productId: ids.extra!, unitAmount: 5000, interval: "year", quantity: 1 } });
});

test("a change put back after a refused card is exactly what was waiting", async () => {
  await subscription({ extraSeats: 2, pendingExtraSeats: 0, pendingFrom: periodEnd });
  const waitingPrices = { base: { productId: "prod_waiting", unitAmount: 1900 }, extra: null };
  const declined = new Stripe.errors.StripeCardError({ type: "card_error", code: "card_declined", message: "declined" });
  const { api, seen } = stripe({ extraSeats: 2, prices: bought }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd, prices: waitingPrices }, {
    updatePlanNow: async () => { throw declined; },
  });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(402, "payment_failed"));
  assert.deepEqual(seen.at(-1), { name: "schedulePlanChange", args: ["sub_1", { base: { productId: "prod_waiting", unitAmount: 1900, interval: "month" } }, meta("team"), periodEnd] });
});

test("what still waits after monthly to yearly starts at the end of the paid year", async () => {
  await subscription({ extraSeats: 2, pendingExtraSeats: 0, pendingFrom: periodEnd });
  const yearEnd = new Date("2029-01-01T00:00:00Z");
  let updated = false;
  const month = stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd });
  const facts = await month.api.planSubscription("sub_1");
  const { api, seen } = stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd }, {
    // Stripe moves the period on when the interval changes.
    planSubscription: async () => (updated ? { ...facts, interval: "year", periodEnd: yearEnd, scheduleId: null } : facts),
    updatePlanNow: async () => { updated = true; },
  });
  assert.deepEqual(await change({ tier: "team", interval: "year" }, api), accepted);
  const ids = await products();
  assert.deepEqual(seen.at(-1), { name: "schedulePlanChange", args: ["sub_1", { base: { productId: ids.team!, unitAmount: 20000, interval: "year" } }, meta("team"), yearEnd] });
});

test("the plan API's endpoints share one limit per app", async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const routes = await Promise.all([
    import("../src/app/api/apps/[slug]/plan-checkout/route"),
    import("../src/app/api/apps/[slug]/plan-change/route"),
    import("../src/app/api/apps/[slug]/plan-seats/route"),
    import("../src/app/api/apps/[slug]/plan-portal/route"),
  ]);
  const { GET } = await import("../src/app/api/apps/[slug]/plan/route");
  const params = Promise.resolve({ slug: "pecc" });
  for (let i = 0; i < 60; i++) {
    // No Stripe: each is counted, then refused as not on sale.
    const response = await routes[i % 4].POST(request("plan-change", {}), { params });
    assert.equal(response.status, 503);
  }
  assert.deepEqual(await answer(await GET(get("plan?account=org_1"), { params })), refused(429, "busy"));
});

test("a Stripe call that might not end before the change's lock does is not started", async () => {
  await subscription();
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const { api, seen } = stripe({}, null, {
      // Stripe answers so slowly that the lock's time is almost gone.
      planSubscription: async () => {
        mock.timers.tick(140_000);
        return (await stripe().api.planSubscription("sub_1"));
      },
    });
    assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(502, "unavailable"));
    assert.deepEqual(seen, []);
  } finally {
    mock.timers.reset();
  }
});

test("a failed read after an upgrade is told as a waiting part not scheduled", async (t) => {
  await subscription({ extraSeats: 2, pendingExtraSeats: 0, pendingFrom: periodEnd });
  const logged = t.mock.method(console, "error", () => {});
  let updated = false;
  const base = await stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd }).api.planSubscription("sub_1");
  const { api, seen } = stripe({ extraSeats: 2 }, { tier: "team", interval: "month", extraSeats: 0, from: periodEnd }, {
    planSubscription: async () => { if (updated) throw new Error("Stripe is down"); return base; },
    updatePlanNow: async () => { updated = true; },
  });
  assert.deepEqual(await change({ tier: "pro", interval: "month" }, api), refused(502, "unavailable"));
  assert.deepEqual(seen.map((s) => s.name), ["releasePlanSchedule"]);
  assert.match(String(logged.mock.calls[0].arguments[0]), /must ask for that part again on its own/);
});
