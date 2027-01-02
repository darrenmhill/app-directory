import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import Stripe from "stripe";

import { cancelSubscription, chargeFacts, releaseSchedule, dashboardUrl, invoiceFacts, planSubscriptionFacts, refundPayment, stripeAdapter, UNDER_LOCK, UNDER_LOCK_LONGEST_MS, stripeApi, subscriptionFacts } from "../src/lib/payments/stripe";

const periodEnd = 1_830_000_000;
const subscription = (fields: object = {}) =>
  ({
    id: "sub_1",
    customer: { id: "cus_1", email: "a@example.com" },
    metadata: { app: "inziteaudio" },
    status: "active",
    cancel_at_period_end: false,
    cancel_at: null,
    items: { data: [{ current_period_end: periodEnd }] },
    ...fields,
  }) as unknown as Stripe.Subscription;

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

test("a subscription is read into the facts the site keeps", () => {
  assert.deepEqual(subscriptionFacts(subscription()), {
    id: "sub_1",
    customerId: "cus_1",
    app: "inziteaudio",
    claim: null,
    partner: null,
    offer: null, place: null,
    email: "a@example.com",
    renewal: "active",
    periodEnd: new Date(periodEnd * 1000),
    pricePence: null, periodDays: null,
  });
  assert.equal(subscriptionFacts(subscription({ metadata: {} })).app, null);
  // Only what checkout puts there: the hash of a token.
  const hash = "0a".repeat(32);
  assert.equal(subscriptionFacts(subscription({ metadata: { claim: hash } })).claim, hash);
  for (const claim of ["", "x", hash.toUpperCase(), `${hash}0`]) assert.equal(subscriptionFacts(subscription({ metadata: { claim } })).claim, null, claim);
  const withPartner = (partnerShare: string) => subscriptionFacts(subscription({ metadata: { partner: "p1", partnerShare } })).partner;
  assert.deepEqual(withPartner("270"), { id: "p1", sharePence: 270 });
  for (const wrong of ["", "-1", "2.5", "x"]) assert.equal(withPartner(wrong), null, wrong);
  const bare = subscriptionFacts(subscription({ customer: "cus_2" }));
  assert.deepEqual([bare.customerId, bare.email], ["cus_2", ""]);
});

test("the renewal state follows the status and a planned cancellation", () => {
  const renewal = (fields: object) => subscriptionFacts(subscription(fields)).renewal;
  assert.equal(renewal({ status: "active" }), "active");
  assert.equal(renewal({ cancel_at_period_end: true }), "cancelling");
  // The customer portal can give a date instead of the flag.
  assert.equal(renewal({ cancel_at: periodEnd }), "cancelling");
  for (const status of ["past_due", "unpaid", "incomplete"]) assert.equal(renewal({ status }), "past_due", status);
  for (const status of ["canceled", "incomplete_expired"]) assert.equal(renewal({ status, cancel_at_period_end: true }), "ended", status);
});

test("a charge gives what was paid and what was refunded", () => {
  const charge = { id: "ch_1", payment_intent: "pi_1", amount: 1199, amount_refunded: 1199 } as Stripe.Charge;
  assert.deepEqual(chargeFacts(charge), { id: "ch_1", paymentIntentId: "pi_1", amountPence: 1199, refundedPence: 1199 });
});

test("a paid invoice is read with what has already been refunded from its charge", () => {
  const invoice = {
    id: "in_1", parent: { subscription_details: { subscription: "sub_1" } }, billing_reason: "subscription_create",
    customer_email: "a@example.com", customer_address: { country: "GB" }, amount_paid: 1199, total_taxes: [{ amount: 200 }],
    currency: "gbp", lines: { data: [{ period: { end: periodEnd } }] },
  } as unknown as Stripe.Invoice;
  const charge = { id: "ch_1", amount_refunded: 500 };
  const facts = (payment: object) => invoiceFacts(invoice, payment as unknown as Stripe.InvoicePayment.Payment);
  const viaIntent = facts({ type: "payment_intent", payment_intent: { id: "pi_1", latest_charge: charge } });
  assert.deepEqual(viaIntent, {
    id: "in_1", subscriptionId: "sub_1", paymentIntentId: "pi_1", chargeId: "ch_1", email: "a@example.com",
    amountPence: 1199, taxPence: 200, country: "GB", currency: "gbp", kind: "new", periodEnd: new Date(periodEnd * 1000), refundedPence: 500,
  });
  const direct = facts({ type: "charge", charge });
  assert.deepEqual([direct.paymentIntentId, direct.chargeId, direct.refundedPence], [null, "ch_1", 500]);
});

test("an invoice's kind follows its billing reason: new, a pro rata change, or a renewal", () => {
  const kind = (billing_reason: string | null) =>
    invoiceFacts({ id: "in_1", billing_reason, lines: { data: [{ period: { end: periodEnd } }] } } as unknown as Stripe.Invoice, undefined).kind;
  assert.equal(kind("subscription_create"), "new");
  assert.equal(kind("subscription_update"), "change");
  for (const reason of ["subscription_cycle", "manual", null]) assert.equal(kind(reason), "renewal", String(reason));
});

test("dashboard links go to test mode with a test key", () => {
  for (const key of ["sk_test_x", "rk_test_x"]) {
    process.env.STRIPE_SECRET_KEY = key;
    assert.equal(dashboardUrl("payments", "pi_1"), "https://dashboard.stripe.com/test/payments/pi_1");
  }
  process.env.STRIPE_SECRET_KEY = "sk_live_x";
  assert.equal(dashboardUrl("subscriptions", "sub_1"), "https://dashboard.stripe.com/subscriptions/sub_1");
});

test("there is no Stripe without both keys, and events must be signed", () => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  assert.equal(stripeApi(), null);
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  assert.equal(stripeApi(), null);
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_x";
  const api = stripeApi();
  assert.ok(api);

  const raw = JSON.stringify({ id: "evt_1", object: "event", type: "invoice.paid" });
  const sign = (secret: string) => {
    const t = Math.floor(Date.now() / 1000);
    return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
  };
  assert.equal(api.event(raw, sign("whsec_x")).id, "evt_1");
  assert.throws(() => api.event(raw, sign("whsec_other")));
});

test("cancelling succeeds when there is nothing left to cancel, and only then", async () => {
  const invalid = (code?: string) => new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", code, message: "no" });
  const stripe = (failure: Error, status: string) => ({
    subscriptions: {
      cancel: async () => { throw failure; },
      retrieve: async () => ({ status }),
    },
  }) as unknown as Stripe;
  await cancelSubscription(stripe(invalid("resource_missing"), "active"), "sub_1");
  await cancelSubscription(stripe(invalid(), "canceled"), "sub_1");
  for (const failure of [
    invalid(),
    new Stripe.errors.StripeConnectionError({ message: "offline" } as never),
    new Stripe.errors.StripeRateLimitError({ type: "rate_limit_error", message: "slow down" } as never),
    new Stripe.errors.StripePermissionError({ type: "invalid_request_error", message: "no permission" } as never),
  ]) {
    await assert.rejects(cancelSubscription(stripe(failure, "active"), "sub_1"), (err) => err === failure);
  }
});

test("a refund already made counts as done, and any other failure is thrown", async () => {
  const invalid = (code?: string) => new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", code, message: "no" });
  const stripe = (failure?: Error) => ({ refunds: { create: async () => { if (failure) throw failure; } } }) as unknown as Stripe;
  await refundPayment(stripe(), "pi_1");
  await refundPayment(stripe(invalid("charge_already_refunded")), "pi_1");
  for (const failure of [invalid(), invalid("resource_missing"), new Stripe.errors.StripeConnectionError({ message: "offline" } as never)]) {
    await assert.rejects(refundPayment(stripe(failure), "pi_1"), (err) => err === failure);
  }
});

const planItem = (role: string, quantity: number, interval = "month", where: "item" | "product" = "product") => ({
  id: `si_${role}`,
  quantity,
  current_period_start: 1_800_000_000, current_period_end: periodEnd,
  metadata: where === "item" ? { role } : {},
  price: { id: `price_${role}`, unit_amount: role === "base" ? 20000 : 5000, recurring: { interval }, product: { id: `prod_${role}`, metadata: where === "product" ? { role } : {} } },
});
const planSub = (fields: object = {}) =>
  subscription({
    metadata: { app: "pecc", kind: "plan", account: "org_1", tier: "team" },
    items: { data: [planItem("base", 1, "year"), planItem("extra", 2, "year")] },
    schedule: null,
    created: 1_790_000_000,
    ...fields,
  });

test("a plan subscription is read into its tier, interval and extra seats", () => {
  assert.deepEqual(planSubscriptionFacts(planSub()), {
    id: "sub_1", customerId: "cus_1", app: "pecc", kind: "plan", account: "org_1", email: "a@example.com",
    status: "active", tier: "team", interval: "year", extraSeats: 2, periodStart: new Date(1_800_000_000_000), periodEnd: new Date(periodEnd * 1000), scheduleId: null,
    created: new Date(1_790_000_000_000),
    // What its items are billed at now, so that a change can keep them.
    prices: { base: { productId: "prod_base", unitAmount: 20000 }, extra: { productId: "prod_extra", unitAmount: 5000 } },
  });
  assert.equal(planSubscriptionFacts(planSub({ schedule: "sub_sched_1" })).scheduleId, "sub_sched_1");
  assert.equal(planSubscriptionFacts(planSub({ schedule: { id: "sub_sched_2" } })).scheduleId, "sub_sched_2");
});

test("a plan's status adds trialing to the renewal states", () => {
  const status = (fields: object) => planSubscriptionFacts(planSub(fields)).status;
  assert.equal(status({ status: "trialing" }), "trialing");
  assert.equal(status({ status: "trialing", cancel_at_period_end: true }), "cancelling");
  assert.equal(status({ cancel_at_period_end: true }), "cancelling");
  assert.equal(status({ status: "past_due" }), "past_due");
  assert.equal(status({ status: "canceled" }), "ended");
  // Its first payment hasn't gone through: not yet a subscription, not past due.
  assert.equal(status({ status: "incomplete" }), "incomplete");
  assert.equal(status({ status: "incomplete_expired" }), "ended");
});

test("extra seats are the quantity of the extra item, marked on the item or its product", () => {
  const seats = (data: object[]) => planSubscriptionFacts(planSub({ items: { data } })).extraSeats;
  assert.equal(seats([planItem("base", 1)]), 0);
  assert.equal(seats([planItem("base", 1), planItem("extra", 3, "month", "item")]), 3);
  // The item's own mark wins over its product's.
  const relabelled = { ...planItem("extra", 4), metadata: { role: "base" } };
  assert.equal(seats([relabelled]), 0);
  assert.equal(planSubscriptionFacts(planSub({ items: { data: [planItem("extra", 2), planItem("base", 1, "month")] } })).interval, "month");
});

test("a plan subscription without its metadata reads as nulls", () => {
  const facts = planSubscriptionFacts(planSub({ metadata: {}, items: { data: [] }, customer: "cus_2" }));
  assert.deepEqual([facts.app, facts.kind, facts.account, facts.tier, facts.interval, facts.extraSeats, facts.email], [null, null, null, null, null, 0, ""]);
});

/** A Stripe client that records what the adapter sends, with the given answers. */
function recorder(answers: { subscription?: object; schedule?: object } = {}) {
  const sent: [string, ...unknown[]][] = [];
  const note = (name: string, answer: (...args: unknown[]) => unknown) => async (...args: unknown[]) => {
    sent.push([name, ...args]);
    return answer(...args);
  };
  const stripe = {
    subscriptions: {
      retrieve: note("subscriptions.retrieve", () => answers.subscription ?? planSub()),
      update: note("subscriptions.update", () => ({})),
    },
    subscriptionSchedules: {
      create: note("subscriptionSchedules.create", () => answers.schedule),
      retrieve: note("subscriptionSchedules.retrieve", () => answers.schedule),
      update: note("subscriptionSchedules.update", () => ({})),
      release: note("subscriptionSchedules.release", () => ({})),
    },
    billingPortal: { sessions: { create: note("billingPortal.sessions.create", () => ({ url: "https://billing.stripe.com/p/session_1" })) } },
    products: { create: note("products.create", () => ({ id: "prod_new" })) },
  } as unknown as Stripe;
  return { api: stripeAdapter(stripe, "whsec_x"), sent };
}

const priceData = (product: string, unit_amount: number, interval: string) =>
  ({ currency: "gbp", product, unit_amount, recurring: { interval }, tax_behavior: "exclusive" });

test("a plan subscription is fetched with its products and customer", async () => {
  const { api, sent } = recorder();
  assert.equal((await api.planSubscription("sub_1")).extraSeats, 2);
  // Asked while a plan event holds its locks, so it gives up in time.
  assert.deepEqual(sent, [["subscriptions.retrieve", "sub_1", { expand: ["items.data.price.product", "customer"] }, UNDER_LOCK]]);
});

test("the time limit under the locks is a small part of any transaction's", () => {
  assert.ok(UNDER_LOCK.timeout! * (UNDER_LOCK.maxNetworkRetries! + 1) < 15_000);
});

test("the longest call under the locks covers both tries and the SDK's wait between them", () => {
  // The SDK waits at most 0.5 s before its first retry (initial delay 0.5 s, never doubled for one retry).
  assert.ok(UNDER_LOCK_LONGEST_MS >= UNDER_LOCK.timeout! * (UNDER_LOCK.maxNetworkRetries! + 1) + 500);
});

test("a charge is read with what has been refunded, and cancels and refunds can be given a time limit", async () => {
  const sent: [string, ...unknown[]][] = [];
  const note = (name: string, answer: () => unknown) => async (...args: unknown[]) => (sent.push([name, ...args]), answer());
  const stripe = {
    charges: { retrieve: note("charges.retrieve", () => ({ id: "ch_1", payment_intent: "pi_1", amount: 1199, amount_refunded: 500 })) },
    subscriptions: { cancel: note("subscriptions.cancel", () => ({})) },
    refunds: { create: note("refunds.create", () => ({})) },
  } as unknown as Stripe;
  const api = stripeAdapter(stripe, "whsec_x");
  assert.deepEqual(await api.charge("ch_1"), { id: "ch_1", paymentIntentId: "pi_1", amountPence: 1199, refundedPence: 500 });
  await api.cancelNow("sub_1", UNDER_LOCK);
  await api.refund("pi_1", UNDER_LOCK);
  await api.refund("pi_2");
  assert.deepEqual(sent, [
    ["charges.retrieve", "ch_1"],
    ["subscriptions.cancel", "sub_1", {}, UNDER_LOCK],
    ["refunds.create", { payment_intent: "pi_1" }, UNDER_LOCK],
    ["refunds.create", { payment_intent: "pi_2" }, undefined],
  ]);
});

test("a change now replaces both items' prices and charges the difference at once", async () => {
  const { api, sent } = recorder();
  await api.updatePlanNow("sub_1", {
    base: { productId: "prod_base", unitAmount: 5000, interval: "year" },
    extra: { productId: "prod_extra", unitAmount: 1000, interval: "year", quantity: 3 },
  }, { tier: "pro" });
  // Made under a change's lock, so each request gives up in time.
  assert.deepEqual(sent[0], ["subscriptions.retrieve", "sub_1", { expand: ["items.data.price.product"] }, UNDER_LOCK]);
  assert.deepEqual(sent[1], ["subscriptions.update", "sub_1", {
    items: [
      { id: "si_base", price_data: priceData("prod_base", 5000, "year"), quantity: 1, metadata: { role: "base" } },
      { id: "si_extra", price_data: priceData("prod_extra", 1000, "year"), quantity: 3, metadata: { role: "extra" } },
    ],
    metadata: { tier: "pro" },
    proration_behavior: "always_invoice",
    payment_behavior: "error_if_incomplete",
  }, UNDER_LOCK]);
});

test("a change now adds the extra item when there is none, and removes it at no extra seats", async () => {
  const base = { productId: "prod_base", unitAmount: 500, interval: "month" as const };
  const lone = recorder({ subscription: planSub({ items: { data: [planItem("base", 1)] } }) });
  await lone.api.updatePlanNow("sub_1", { base, extra: { productId: "prod_extra", unitAmount: 100, interval: "month", quantity: 1 } }, {});
  assert.deepEqual((lone.sent[1][2] as { items: object[] }).items[1], { price_data: priceData("prod_extra", 100, "month"), quantity: 1, metadata: { role: "extra" } });

  for (const extra of [undefined, { productId: "prod_extra", unitAmount: 100, interval: "month" as const, quantity: 0 }]) {
    const both = recorder();
    await both.api.updatePlanNow("sub_1", { base, extra }, {});
    assert.deepEqual((both.sent[1][2] as { items: object[] }).items, [
      { id: "si_base", price_data: priceData("prod_base", 500, "month"), quantity: 1, metadata: { role: "base" } },
      { id: "si_extra", deleted: true },
    ]);
  }
});

const schedule = (phases: object[], fields: object = {}) => ({
  id: "sub_sched_1",
  status: "active",
  current_phase: { start_date: 1_800_000_000, end_date: periodEnd },
  phases,
  ...fields,
});
const currentPhase = {
  start_date: 1_800_000_000, end_date: periodEnd, trial_end: null, metadata: { tier: "team" },
  items: [{ price: "price_base", quantity: 1, metadata: {} }, { price: { id: "price_extra" }, quantity: 2, metadata: { role: "extra" } }],
};

test("a change at the period end keeps the current phase and adds the next, made from the subscription the first time", async () => {
  const from = new Date(periodEnd * 1000);
  const items = { base: { productId: "prod_base", unitAmount: 500, interval: "month" as const }, extra: { productId: "prod_extra", unitAmount: 100, interval: "month" as const, quantity: 1 } };
  const { api, sent } = recorder({ schedule: schedule([currentPhase]) });
  await api.schedulePlanChange("sub_1", items, { tier: "solo" }, from);
  assert.deepEqual(sent.map(([name]) => name), ["subscriptions.retrieve", "subscriptionSchedules.create", "subscriptionSchedules.update"]);
  assert.deepEqual(sent[0], ["subscriptions.retrieve", "sub_1", {}, UNDER_LOCK]);
  assert.deepEqual(sent[1], ["subscriptionSchedules.create", { from_subscription: "sub_1" }, UNDER_LOCK]);
  assert.deepEqual(sent[2], ["subscriptionSchedules.update", "sub_sched_1", {
    end_behavior: "release",
    proration_behavior: "none",
    phases: [
      {
        start_date: 1_800_000_000, end_date: periodEnd, automatic_tax: { enabled: true }, metadata: { tier: "team" },
        items: [{ price: "price_base", quantity: 1, metadata: {} }, { price: "price_extra", quantity: 2, metadata: { role: "extra" } }],
      },
      {
        start_date: periodEnd,
        automatic_tax: { enabled: true },
        proration_behavior: "none",
        duration: { interval: "month", interval_count: 1 },
        metadata: { tier: "solo" },
        items: [
          { price_data: priceData("prod_base", 500, "month"), quantity: 1, metadata: { role: "base" } },
          { price_data: priceData("prod_extra", 100, "month"), quantity: 1, metadata: { role: "extra" } },
        ],
      },
    ],
  }, UNDER_LOCK]);

  // With a schedule already there, it is reused, and a trial in the current phase is kept.
  const again = recorder({
    subscription: planSub({ schedule: "sub_sched_1" }),
    schedule: schedule([{ ...currentPhase, trial_end: periodEnd }, { start_date: periodEnd, items: [] }]),
  });
  await again.api.schedulePlanChange("sub_1", { base: items.base }, { tier: "solo" }, from);
  assert.deepEqual(again.sent.map(([name]) => name), ["subscriptions.retrieve", "subscriptionSchedules.retrieve", "subscriptionSchedules.update"]);
  const phases = (again.sent[2][2] as { phases: { trial_end?: number; items: object[] }[] }).phases;
  assert.equal(phases.length, 2);
  assert.equal(phases[0].trial_end, periodEnd);
  assert.deepEqual(phases[1].items, [{ price_data: priceData("prod_base", 500, "month"), quantity: 1, metadata: { role: "base" } }]);
});

test("a pending change is read from the phase after the current one", async () => {
  const next = {
    start_date: periodEnd, end_date: periodEnd + 2_600_000, metadata: { tier: "solo" },
    items: [
      { quantity: 1, metadata: {}, price: { id: "price_b", unit_amount: 1000, recurring: { interval: "month" }, product: { id: "prod_b", metadata: { role: "base" } } } },
      { quantity: 4, metadata: { role: "extra" }, price: { id: "price_e", unit_amount: 400, recurring: { interval: "month" }, product: { id: "prod_e", metadata: {} } } },
    ],
  };
  const { api, sent } = recorder({ schedule: schedule([currentPhase, next]) });
  assert.deepEqual(await api.planSchedule("sub_sched_1"), {
    tier: "solo", interval: "month", extraSeats: 4, from: new Date(periodEnd * 1000),
    prices: { base: { productId: "prod_b", unitAmount: 1000 }, extra: { productId: "prod_e", unitAmount: 400 } },
  });
  assert.deepEqual(sent, [["subscriptionSchedules.retrieve", "sub_sched_1", { expand: ["phases.items.price.product"] }, UNDER_LOCK]]);

  assert.equal(await recorder({ schedule: schedule([currentPhase]) }).api.planSchedule("sub_sched_1"), null);
  assert.equal(await recorder({ schedule: schedule([currentPhase, next], { status: "released" }) }).api.planSchedule("sub_sched_1"), null);
  const bare = await recorder({ schedule: schedule([currentPhase, { ...next, metadata: null, items: [] }]) }).api.planSchedule("sub_sched_1");
  assert.deepEqual(bare, { tier: null, interval: null, extraSeats: 0, from: new Date(periodEnd * 1000), prices: { base: null, extra: null } });
});

test("a pending change is released, a portal session opened and a product made", async () => {
  const { api, sent } = recorder();
  await api.releasePlanSchedule("sub_sched_1");
  assert.equal(await api.portal("cus_1", "https://pe-cc.example/org/billing"), "https://billing.stripe.com/p/session_1");
  assert.equal(await api.createProduct("PE-CC Team", { app: "pecc", tier: "team", role: "base" }), "prod_new");
  assert.deepEqual(sent, [
    // Asked while a change holds its lock, so it gives up in time.
    ["subscriptionSchedules.release", "sub_sched_1", {}, UNDER_LOCK],
    ["billingPortal.sessions.create", { customer: "cus_1", return_url: "https://pe-cc.example/org/billing" }],
    ["products.create", { name: "PE-CC Team", metadata: { app: "pecc", tier: "team", role: "base" } }, UNDER_LOCK],
  ]);
});

test("releasing a schedule already released counts as done, and only then", async () => {
  const invalid = new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "already released" });
  const stripe = (failure: Error | null, status: string) => ({
    subscriptionSchedules: {
      release: async () => { if (failure) throw failure; },
      retrieve: async () => ({ status }),
    },
  }) as unknown as Stripe;
  await releaseSchedule(stripe(null, "active"), "sub_sched_1");
  for (const status of ["released", "canceled", "completed"]) await releaseSchedule(stripe(invalid, status), "sub_sched_1");
  await assert.rejects(releaseSchedule(stripe(invalid, "active"), "sub_sched_1"), (err) => err === invalid);
  const offline = new Stripe.errors.StripeConnectionError({ message: "offline" } as never);
  await assert.rejects(releaseSchedule(stripe(offline, "released"), "sub_sched_1"), (err) => err === offline);
});

const licenceItem = { id: "si_1", quantity: 1, current_period_end: periodEnd, price: { currency: "gbp", unit_amount: 2500, product: "prod_1", recurring: { interval: "year", interval_count: 1 } } };

test("a licence's price is read, and how long it pays for", () => {
  const read = (...data: object[]) => { const { pricePence, periodDays } = subscriptionFacts(subscription({ items: { data } })); return [pricePence, periodDays]; };
  assert.deepEqual(read(licenceItem), [2500, 365]);
  assert.deepEqual(read({ ...licenceItem, price: { ...licenceItem.price, recurring: { interval: "day", interval_count: 90 } } }), [2500, 90]);
  assert.deepEqual(read(licenceItem, licenceItem), [null, null]);
});

test("a new renewal price replaces the old one, keeps the length and charges nothing now", async () => {
  const { api, sent } = recorder({ subscription: subscription({ items: { data: [licenceItem] } }) });
  await api.setRenewalPrice("sub_1", 3000);
  assert.deepEqual(sent[1], ["subscriptions.update", "sub_1", {
    items: [{ id: "si_1", quantity: 1, price_data: { currency: "gbp", product: "prod_1", unit_amount: 3000, recurring: { interval: "year", interval_count: 1 }, tax_behavior: "exclusive" } }],
    proration_behavior: "none",
  }]);
  const two = recorder({ subscription: subscription({ items: { data: [licenceItem, licenceItem] } }) });
  await assert.rejects(two.api.setRenewalPrice("sub_1", 3000));
  assert.equal(two.sent.length, 1);
});
