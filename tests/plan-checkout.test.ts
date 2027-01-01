import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import type Stripe from "stripe";

import { apps } from "../src/lib/apps";
import { planRequest } from "../src/lib/plans/api-auth";
import { planCheckoutParams, startPlanCheckout } from "../src/lib/plans/checkout";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

const SECRET = "s3cret-for-the-plan-api", ORIGIN = "https://app.example.com";
const HOUR = 3600_000;

const team = { app: "pecc", tier: "team", name: "Team", includedUsers: 2, maxUsers: 5, sortOrder: 1, isOnSale: true, monthlyPence: 2000, yearlyPence: 20000, extraUserMonthlyPence: 500, extraUserYearlyPence: 5000 };

beforeEach(async () => {
  process.env.PLAN_SECRET_PECC = SECRET;
  process.env.PLAN_APP_ORIGIN_PECC = ORIGIN;
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
  await prisma.plan.create({ data: team });
});
after(async () => {
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
  await prisma.$disconnect();
});

const good = { account: "org_1", email: "a@example.com", tier: "team", interval: "month", returnUrl: `${ORIGIN}/org/billing`, consent: true };
const post = (body: unknown = good, headers: Record<string, string> = {}) =>
  new Request("https://apps.inzite.com/api/apps/pecc/plan-checkout", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}`, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const limit = () => new SlidingLimit(60, 60_000);

/** Stripe that keeps what Checkout was asked for. */
function stripe() {
  const asked: Stripe.Checkout.SessionCreateParams[] = [];
  const api = fakeStripe({ checkout: async (params) => (asked.push(params), "https://checkout.stripe.com/c/pay/cs_test_1") });
  return { api, asked };
}
async function answer(response: Response) {
  return [response.status, await response.json()];
}
const ask = async (changes: object, api = fakeStripe()) => answer(await startPlanCheckout(post({ ...good, ...changes }), "pecc", api, limit()));
const refused = (status: number, error: string) => [status, { error }];

test("only a plan app has a plan API", async () => {
  for (const slug of ["nothing", "inziteaudio", "__proto__"]) {
    const response = await planRequest(post(), slug, limit());
    assert.ok(response instanceof Response);
    assert.equal(response.status, 404);
  }
});

test("a request with the app's secret is read", async () => {
  const request = await planRequest(post(), "pecc", limit());
  assert.ok(!(request instanceof Response));
  assert.equal(request.app, apps.pecc);
  assert.deepEqual(request.body, good);
});

test("without a plan secret nothing is on sale", async () => {
  for (const value of [undefined, ""]) {
    if (value === undefined) delete process.env.PLAN_SECRET_PECC;
    else process.env.PLAN_SECRET_PECC = value;
    assert.deepEqual(await ask({}), refused(503, "not_on_sale"));
  }
});

test("a missing or wrong secret is refused", async () => {
  const api = fakeStripe();
  const wrong = [`Bearer ${"x".repeat(SECRET.length)}`, "Bearer ", "Bearer short", SECRET, `Basic ${SECRET}`];
  for (const authorization of wrong) {
    assert.deepEqual(await answer(await startPlanCheckout(post(good, { authorization }), "pecc", api, limit())), refused(401, "unauthorized"));
  }
  const none = new Request("https://apps.inzite.com/api/apps/pecc/plan-checkout", { method: "POST" });
  assert.equal((await startPlanCheckout(none, "pecc", api, limit())).status, 401);
  assert.deepEqual(api.calls, []);
});

test("an app is held to its limit, which a wrong secret doesn't use up", async () => {
  const shared = new SlidingLimit(2, HOUR), api = fakeStripe();
  for (let i = 0; i < 3; i++) await startPlanCheckout(post(good, { authorization: "Bearer no" }), "pecc", api, shared);
  for (let i = 0; i < 2; i++) assert.equal((await startPlanCheckout(post(), "pecc", api, shared)).status, 200);
  assert.deepEqual(await answer(await startPlanCheckout(post(), "pecc", api, shared)), refused(429, "busy"));
});

test("only a small JSON body is read", async () => {
  const api = fakeStripe();
  const status = async (request: Request) => (await startPlanCheckout(request, "pecc", api, limit())).status;
  assert.equal(await status(post("{not json")), 400);
  assert.equal(await status(post(good, { "content-type": "text/plain" })), 415);
  assert.equal(await status(post({ ...good, padding: "a".repeat(8192) })), 413);
  assert.deepEqual(api.calls, []);
});

test("a request that isn't right is refused", async () => {
  const api = fakeStripe();
  const bad = [
    { account: "" }, { account: "a".repeat(65) }, { account: "org 1" }, { account: 7 },
    { email: "nobody" }, { email: undefined }, { tier: "" }, { interval: "week" },
    { extraSeats: -1 }, { extraSeats: 1.5 }, { extraSeats: "1" }, { returnUrl: undefined },
    { consent: undefined }, { consent: false }, { consent: "yes" },
  ];
  for (const changes of bad) assert.deepEqual(await ask(changes, api), refused(400, "bad_request"), JSON.stringify(changes));
  for (const body of ["null", "[]", '"x"']) assert.equal((await startPlanCheckout(post(body), "pecc", api, limit())).status, 400);
  assert.deepEqual(api.calls, []);
});

test("Checkout returns only to the app's own origin", async () => {
  const api = fakeStripe();
  const elsewhere = ["https://evil.example.com/org", "http://app.example.com/org", "https://app.example.com:8443/", "https://app.example.com.evil.example/", "/org/billing", "javascript:alert(1)"];
  for (const returnUrl of elsewhere) assert.deepEqual(await ask({ returnUrl }, api), refused(400, "bad_return_url"), returnUrl);
  delete process.env.PLAN_APP_ORIGIN_PECC;
  assert.deepEqual(await ask({}, api), refused(400, "bad_return_url"));
  assert.deepEqual(api.calls, []);
});

test("the app's origin may be written with a slash or a path", async () => {
  const own = process.env.PLAN_APP_ORIGIN_PECC!;
  for (const written of [`${own}/`, `${own}/org/billing`]) {
    process.env.PLAN_APP_ORIGIN_PECC = written;
    // No plan is stored, so an address that is let through gets as far as that
    assert.deepEqual(await ask({ tier: "nothing" }, fakeStripe()), refused(404, "no_such_plan"), written);
    assert.deepEqual(await ask({ returnUrl: "https://evil.example.com/org" }, fakeStripe()), refused(400, "bad_return_url"));
  }
  process.env.PLAN_APP_ORIGIN_PECC = "not an address";
  assert.deepEqual(await ask({}, fakeStripe()), refused(400, "bad_return_url"));
});

test("a plan that isn't offered isn't found", async () => {
  const api = fakeStripe();
  assert.deepEqual(await ask({ tier: "nothing" }, api), refused(404, "no_such_plan"));
  await prisma.plan.updateMany({ data: { yearlyPence: null } });
  assert.deepEqual(await ask({ interval: "year" }, api), refused(404, "no_such_plan"));
  await prisma.plan.updateMany({ data: { isOnSale: false } });
  assert.deepEqual(await ask({}, api), refused(404, "no_such_plan"));
  assert.deepEqual(api.calls, []);
});

test("a plan that isn't self-service, or more users than it takes, is Contact us", async () => {
  const api = fakeStripe(), contact = refused(403, "contact_us");
  assert.deepEqual(await ask({ extraSeats: 4 }, api), contact);
  for (const maxUsers of [null, 6]) {
    await prisma.plan.updateMany({ data: { maxUsers } });
    assert.deepEqual(await ask({}, api), contact);
  }
  await prisma.plan.updateMany({ data: { maxUsers: 5, extraUserMonthlyPence: null } });
  assert.deepEqual(await ask({ extraSeats: 1 }, api), contact);
  assert.deepEqual(api.calls, []);
});

test("the limit on self-service is the one set for the app", async () => {
  await prisma.planApp.create({ data: { app: "pecc", selfServeMaxUsers: 10 } });
  await prisma.plan.updateMany({ data: { maxUsers: 10 } });
  assert.equal((await ask({ extraSeats: 8 }))[0], 200);
  assert.deepEqual(await ask({ extraSeats: 9 }), refused(403, "contact_us"));
});

test("an organisation with a subscription that hasn't ended can't buy another", async () => {
  const api = fakeStripe();
  const sub = { app: "pecc", account: "org_1", email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", tier: "team", interval: "month", currentPeriodEnd: new Date("2028-01-01") };
  await prisma.planSubscription.create({ data: { ...sub, status: "past_due" } });
  assert.deepEqual(await ask({}, api), refused(409, "already_subscribed"));
  assert.deepEqual(api.calls, []);
  await prisma.planSubscription.updateMany({ data: { status: "ended" } });
  assert.equal((await ask({}, api))[0], 200);
});

test("without Stripe nothing is on sale, and a failure of it is told", async (t) => {
  assert.deepEqual(await answer(await startPlanCheckout(post(), "pecc", null, limit())), refused(503, "not_on_sale"));
  const logged = t.mock.method(console, "error", () => {});
  const api = fakeStripe({ checkout: async () => Promise.reject(new Error("Stripe is down")) });
  assert.deepEqual(await ask({}, api), refused(502, "unavailable"));
  assert.equal(logged.mock.callCount(), 1);
});

test("the buyer is sent to Checkout for the plan and its extra users, under the plan's products", async () => {
  const { api, asked } = stripe();
  assert.deepEqual(await ask({ extraSeats: 3, interval: "year", returnUrl: `${ORIGIN}/org/billing?tab=plan` }, api), [200, { url: "https://checkout.stripe.com/c/pay/cs_test_1" }]);

  const params = asked[0], consentAt = String(params.metadata!.consentAt);
  assert.ok(Date.now() - Date.parse(consentAt) < 60_000);
  const metadata = { app: "pecc", kind: "plan", account: "org_1", tier: "team", consentAt };
  const price = (product: string, unit_amount: number) => ({ currency: "gbp", product, unit_amount, recurring: { interval: "year" }, tax_behavior: "exclusive" });
  assert.deepEqual(params, {
    mode: "subscription",
    line_items: [
      { quantity: 1, price_data: price("prod_1", 20000) },
      { quantity: 3, price_data: price("prod_2", 5000) },
    ],
    automatic_tax: { enabled: true },
    // Inzite is the seller, whatever the Stripe account does by default
    managed_payments: { enabled: false },
    billing_address_collection: "required",
    customer_email: "a@example.com",
    client_reference_id: "org_1",
    metadata,
    subscription_data: { metadata, trial_period_days: undefined },
    success_url: `${ORIGIN}/org/billing?tab=plan&billing=done`,
    cancel_url: `${ORIGIN}/org/billing?tab=plan&billing=cancelled`,
  });
});

test("there is no extra item with no extra users, and a trial only when one is set", async () => {
  const input = { account: "org_1", email: "a@example.com", interval: "month" as const, extraSeats: 0, returnUrl: `${ORIGIN}/back` };
  const plan = await prisma.plan.findFirstOrThrow(), products = { baseProductId: "prod_base", extraProductId: "prod_extra" };
  const params = (trialDays: number) => planCheckoutParams(apps.pecc, plan, { trialDays }, input, products, new Date());
  assert.equal(params(0).line_items!.length, 1);
  assert.equal(params(0).subscription_data!.trial_period_days, undefined);
  assert.equal(params(14).subscription_data!.trial_period_days, 14);

  await prisma.planApp.create({ data: { app: "pecc", trialDays: 30 } });
  const { api, asked } = stripe();
  assert.equal((await ask({}, api))[0], 200);
  assert.equal(asked[0].subscription_data!.trial_period_days, 30);
});

test("the trial is given only once to an organisation", async () => {
  await prisma.planApp.create({ data: { app: "pecc", trialDays: 7 } });
  const { api, asked } = stripe();
  assert.equal((await ask({}, api))[0], 200);
  assert.equal(asked[0].subscription_data!.trial_period_days, 7);

  const ended = { app: "pecc", account: "org_1", email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", tier: "team", interval: "month", status: "ended", currentPeriodEnd: new Date("2026-01-01") };
  await prisma.planSubscription.create({ data: ended });
  assert.equal((await ask({}, api))[0], 200);
  assert.equal(asked[1].subscription_data!.trial_period_days, undefined);
  // Another organisation still has its own.
  assert.equal((await ask({ account: "org_2" }, api))[0], 200);
  assert.equal(asked[2].subscription_data!.trial_period_days, 7);
});

test("a failure of the database is told as any other", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const down = async () => Promise.reject(new Error("database is down"));
  for (const [model, method] of [["plan", "findUnique"], ["planApp", "findUnique"], ["planSubscription", "findFirst"]] as const) {
    const delegate = prisma[model] as unknown as Record<string, unknown>, real = delegate[method];
    delegate[method] = down;
    try {
      assert.deepEqual(await ask({}), refused(502, "unavailable"), `${model}.${method}`);
    } finally {
      delegate[method] = real;
    }
  }
  assert.equal(logged.mock.callCount(), 3);
});
