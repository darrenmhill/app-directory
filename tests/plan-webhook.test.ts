import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import type Stripe from "stripe";

import type { InvoiceFacts, PlanScheduleFacts, PlanSubscriptionFacts } from "../src/lib/payments/stripe";
import { handleEvent } from "../src/lib/payments/webhook";
import { hasSubscribed, liveSubscription } from "../src/lib/plans/plans";
import { planState } from "../src/lib/plans/state";
import { prisma } from "../src/lib/prisma";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.KEY_LINK_SECRET ??= randomBytes(32).toString("base64");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

const plans = [
  { app: "pecc", tier: "starter", name: "Starter", includedUsers: 1, maxUsers: 3, sortOrder: 1, isOnSale: true, monthlyPence: 1000, yearlyPence: 10000, extraUserMonthlyPence: 400, extraUserYearlyPence: 4000 },
  { app: "pecc", tier: "team", name: "Team", includedUsers: 3, maxUsers: 5, sortOrder: 2, isOnSale: true, monthlyPence: 2000, yearlyPence: 20000, extraUserMonthlyPence: 500, extraUserYearlyPence: 5000 },
];

async function empty() {
  await prisma.planNotice.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.licence.deleteMany();
}
beforeEach(async () => {
  await empty();
  await prisma.plan.createMany({ data: plans });
});
after(async () => {
  await empty();
  await prisma.$disconnect();
});

const y2028 = new Date("2028-01-01T00:00:00Z"), y2029 = new Date("2029-01-01T00:00:00Z");
/** When Stripe made a subscription: day n of 2027. */
const made = (day: number) => new Date(Date.UTC(2027, 0, day));
const meta = { app: "pecc", kind: "plan", account: "org_1", tier: "team" };

const event = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
const completed = (extra: object = {}) =>
  event("checkout.session.completed", {
    mode: "subscription", payment_status: "no_payment_required", subscription: "sub_p1", metadata: meta,
    customer_details: { email: "session@example.com" }, ...extra,
  });
const updated = (id = "sub_p1", metadata: object = meta) => event("customer.subscription.updated", { id, metadata });
const deleted = (id = "sub_p1") => event("customer.subscription.deleted", { id, metadata: meta });
const invoiceEvent = (type: string, id = "in_p1", subscription = "sub_p1", metadata: object | undefined = meta) =>
  event(type, { id, parent: { subscription_details: { subscription, metadata } } });
const refunded = (amount_refunded: number) => event("charge.refunded", { id: "ch_p1", payment_intent: "pi_p1", amount: 2400, amount_refunded });

const facts = (extra: Partial<PlanSubscriptionFacts> = {}): PlanSubscriptionFacts => ({
  id: "sub_p1", customerId: "cus_p1", app: "pecc", kind: "plan", account: "org_1", email: "buyer@example.com",
  status: "trialing", tier: "team", interval: "month", extraSeats: 0, periodStart: made(1), periodEnd: y2028, scheduleId: null, created: made(1), ...extra,
});
const invoice = (id: string, extra: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  id, subscriptionId: "sub_p1", paymentIntentId: "pi_p1", chargeId: "ch_p1", email: "invoice@example.com",
  amountPence: 2400, taxPence: 400, country: "GB", currency: "gbp", kind: "new", periodEnd: y2028, refundedPence: 0, ...extra,
});

/** Stripe whose plan subscriptions are as `now` says, changed by the test as it goes. */
function stripe(now: Record<string, Partial<PlanSubscriptionFacts>> = { sub_p1: {} }, more: Parameters<typeof fakeStripe>[0] = {}) {
  const cancelled: string[] = [], refundedIntents: string[] = [];
  const api = fakeStripe({
    planSubscription: async (id) => facts({ id, ...now[id] }),
    invoice: async (i) => invoice(i.id),
    cancelNow: async (id) => void cancelled.push(id),
    refund: async (pi) => void refundedIntents.push(pi),
    ...more,
  });
  return { api, now, cancelled, refundedIntents };
}
const send = async () => {};
const handle = (e: Stripe.Event, api: ReturnType<typeof fakeStripe>) => handleEvent(e, api, send);

const rows = () => prisma.planSubscription.findMany({ orderBy: { createdAt: "asc" } });
const notices = async () => (await prisma.planNotice.findMany({ orderBy: [{ version: "asc" }, { createdAt: "asc" }] })).map((n) => ({ ...n, state: JSON.parse(n.body) }));

test("a trial checkout makes one trialing subscription and one notice, and no licence", async () => {
  const { api } = stripe();
  await handle(completed(), api);
  const [sub, ...others] = await rows();
  assert.equal(others.length, 0);
  assert.deepEqual(
    [sub.app, sub.account, sub.email, sub.stripeCustomerId, sub.stripeSubscriptionId, sub.tier, sub.interval, sub.extraSeats, sub.status, sub.currentPeriodEnd, sub.version],
    ["pecc", "org_1", "buyer@example.com", "cus_p1", "sub_p1", "team", "month", 0, "trialing", y2028, 1],
  );
  assert.deepEqual([sub.pendingTier, sub.pendingInterval, sub.pendingExtraSeats, sub.pendingFrom], [null, null, null, null]);
  const [notice, ...more] = await notices();
  assert.equal(more.length, 0);
  assert.deepEqual([notice.app, notice.account, notice.version, notice.sentAt, notice.attempts], ["pecc", "org_1", 1, null, 0]);
  assert.ok(Math.abs(notice.nextAttemptAt.getTime() - Date.now()) < 60_000);
  const { issued, ...state } = notice.state;
  assert.ok(Math.abs(issued - Date.now() / 1000) < 60);
  assert.deepEqual(state, {
    app: "pecc", account: "org_1", tier: "team", interval: "month", seats: 3, status: "trialing", currentPeriodEnd: y2028.getTime() / 1000,
    pendingTier: null, pendingInterval: null, pendingSeats: null, pendingFrom: null, version: 1,
  });
  assert.equal(await prisma.licence.count(), 0);
});

test("the email comes from the checkout when the customer has none", async () => {
  await handle(completed(), stripe({ sub_p1: { email: "" } }).api);
  assert.equal((await rows())[0].email, "session@example.com");
});

test("an unpaid or one-off checkout does nothing", async () => {
  const { api } = stripe();
  for (const e of [completed({ payment_status: "unpaid" }), completed({ mode: "payment" }), completed({ subscription: null })]) await handle(e, api);
  assert.deepEqual([(await rows()).length, await prisma.planNotice.count()], [0, 0]);
});

test("the same event twice: one subscription, one notice", async () => {
  const { api } = stripe();
  await handle(completed(), api);
  await handle(completed(), api);
  assert.equal((await rows()).length, 1);
  assert.deepEqual((await notices()).map((n) => n.version), [1]);
});

test("updated before completed: one subscription, one notice", async () => {
  const { api } = stripe();
  await handle(updated(), api);
  await handle(completed(), api);
  await handle(invoiceEvent("invoice.paid"), stripe({ sub_p1: {} }, { invoice: async (i) => invoice(i.id, { amountPence: 0 }) }).api);
  assert.equal((await rows()).length, 1);
  assert.equal(await prisma.planNotice.count(), 1);
});

test("events side by side: one subscription, one notice, one payment", async () => {
  for (let i = 0; i < 5; i++) {
    await prisma.planNotice.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.planSubscription.deleteMany();
    const { api } = stripe({ sub_p1: { status: "active" } });
    await Promise.all([completed(), invoiceEvent("invoice.paid"), updated(), completed(), invoiceEvent("invoice.paid")].map((e) => handle(e, api)));
    assert.deepEqual([(await rows()).length, await prisma.planNotice.count(), await prisma.payment.count()], [1, 1, 1]);
  }
});

test("more seats: the version rises once and the notice has the new seats", async () => {
  const { api, now } = stripe();
  await handle(completed(), api);
  now.sub_p1 = { status: "active", extraSeats: 2 };
  await handle(updated(), api);
  await handle(updated(), api);
  const sub = (await rows())[0];
  assert.deepEqual([sub.extraSeats, sub.status, sub.version], [2, "active", 2]);
  assert.deepEqual((await notices()).map((n) => [n.version, n.state.version, n.state.seats, n.state.status]), [[1, 1, 3, "trialing"], [2, 2, 5, "active"]]);
});

test("a waiting change is read from the schedule, and cleared when there is none", async () => {
  const from = y2028;
  const next: PlanScheduleFacts = { tier: "starter", interval: "month", extraSeats: 1, from };
  const asked: string[] = [];
  const { api, now } = stripe({ sub_p1: { status: "active", extraSeats: 2, scheduleId: "sub_sched_1" } }, {
    planSchedule: async (id) => (asked.push(id), next),
  });
  await handle(completed(), api);
  assert.deepEqual(asked, ["sub_sched_1"]);
  let sub = (await rows())[0];
  assert.deepEqual([sub.pendingTier, sub.pendingInterval, sub.pendingExtraSeats, sub.pendingFrom], ["starter", null, 1, from]);
  let state = (await notices()).at(-1)!.state;
  assert.deepEqual([state.seats, state.pendingTier, state.pendingInterval, state.pendingSeats, state.pendingFrom], [5, "starter", null, 2, from.getTime() / 1000]);

  // Fewer seats only, same tier and interval: only the seats are waiting.
  next.tier = "team";
  await handle(updated(), api);
  sub = (await rows())[0];
  assert.deepEqual([sub.pendingTier, sub.pendingInterval, sub.pendingExtraSeats, sub.version], [null, null, 1, 2]);
  state = (await notices()).at(-1)!.state;
  assert.deepEqual([state.pendingTier, state.pendingSeats, state.pendingFrom], [null, 4, from.getTime() / 1000]);

  // Year to month at the end of the period.
  now.sub_p1 = { status: "active", interval: "year", scheduleId: "sub_sched_1" };
  Object.assign(next, { interval: "month", extraSeats: 0 });
  await handle(updated(), api);
  state = (await notices()).at(-1)!.state;
  assert.deepEqual([state.interval, state.pendingInterval, state.pendingSeats, state.pendingTier], ["year", "month", null, null]);

  now.sub_p1 = { status: "active", interval: "year", scheduleId: null };
  await handle(updated(), api);
  sub = (await rows())[0];
  assert.deepEqual([sub.pendingTier, sub.pendingInterval, sub.pendingExtraSeats, sub.pendingFrom, sub.version], [null, null, null, null, 4]);
  assert.equal(asked.length, 3);
});

test("a schedule with nothing different waiting is no change", async () => {
  const { api } = stripe({ sub_p1: { scheduleId: "sub_sched_1" } }, {
    planSchedule: async () => ({ tier: "team", interval: "month", extraSeats: 0, from: y2028 }),
  });
  await handle(completed(), api);
  const sub = (await rows())[0];
  assert.deepEqual([sub.pendingTier, sub.pendingInterval, sub.pendingExtraSeats, sub.pendingFrom], [null, null, null, null]);
});

test("a paid invoice is one payment for the plan; a trial's 0 pence invoice is none", async () => {
  const free = stripe({ sub_p1: {} }, { invoice: async (i) => invoice(i.id, { amountPence: 0, taxPence: 0 }) }).api;
  await handle(invoiceEvent("invoice.paid", "in_trial"), free);
  assert.equal(await prisma.payment.count(), 0);
  assert.equal((await rows())[0].status, "trialing");

  const { api, now } = stripe();
  now.sub_p1 = { status: "active", periodEnd: y2029 };
  await handle(invoiceEvent("invoice.paid", "in_p1"), api);
  await handle(invoiceEvent("invoice.paid", "in_p1"), api);
  const sub = (await rows())[0];
  assert.deepEqual([sub.status, sub.currentPeriodEnd], ["active", y2029]);
  const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_p1" } });
  assert.deepEqual(
    [p.app, p.planSubscriptionId, p.licenceId, p.stripePaymentIntentId, p.stripeChargeId, p.email, p.amountPence, p.taxPence, p.kind, p.status],
    ["pecc", sub.id, null, "pi_p1", "ch_p1", "buyer@example.com", 2400, 400, "new", "paid"],
  );
  assert.equal(await prisma.payment.count(), 1);
  assert.equal(await prisma.licence.count(), 0);
});

test("a failed payment makes it past due", async () => {
  const { api, now } = stripe({ sub_p1: { status: "active" } });
  await handle(completed(), api);
  now.sub_p1 = { status: "past_due" };
  await handle(invoiceEvent("invoice.payment_failed"), api);
  assert.equal((await rows())[0].status, "past_due");
  assert.deepEqual((await notices()).map((n) => n.state.status), ["active", "past_due"]);
});

test("while a payment is owed, the period's end is the end of what was paid, however long it is owed", async () => {
  const day = (text: string) => new Date(`${text}T00:00:00Z`);
  const { api, now } = stripe({ sub_p1: { status: "active", periodStart: day("2027-01-05"), periodEnd: day("2027-02-05") } });
  await handle(completed(), api);
  const told = async () => { const { state } = (await notices()).at(-1)!; return [state.status, new Date(Number(state.currentPeriodEnd) * 1000).toISOString().slice(0, 10)]; };
  // Stripe moves on to the new period before its payment fails
  now.sub_p1 = { status: "active", periodStart: day("2027-02-05"), periodEnd: day("2027-03-05") };
  await handle(invoiceEvent("invoice.payment_failed"), api);
  now.sub_p1 = { ...now.sub_p1, status: "past_due" };
  await handle(invoiceEvent("invoice.payment_failed"), api);
  assert.deepEqual(await told(), ["past_due", "2027-02-05"]);
  const count = (await notices()).length;
  now.sub_p1 = { status: "past_due", periodStart: day("2027-03-05"), periodEnd: day("2027-04-05") };
  await handle(invoiceEvent("invoice.payment_failed"), api);
  assert.equal((await rows())[0].currentPeriodEnd.toISOString().slice(0, 10), "2027-02-05");
  assert.equal((await notices()).length, count, "nothing new to tell");
  now.sub_p1 = { ...now.sub_p1, status: "active" };
  await handle(invoiceEvent("invoice.payment_failed"), api);
  assert.deepEqual(await told(), ["active", "2027-04-05"]);
});

test("deleted ends it with a notice, and ended stays ended", async () => {
  const { api } = stripe({ sub_p1: { status: "active" } });
  await handle(completed(), api);
  // Stripe may still answer with the state from before.
  await handle(deleted(), api);
  await handle(updated(), api);
  await handle(invoiceEvent("invoice.paid", "in_late"), api);
  const sub = (await rows())[0];
  assert.deepEqual([sub.status, sub.version], ["ended", 2]);
  assert.deepEqual((await notices()).map((n) => n.state.status), ["active", "ended"]);
});

test("a refund of a plan payment is recorded, and does not cancel the plan", async () => {
  const { api, cancelled } = stripe({ sub_p1: { status: "active" } });
  await handle(invoiceEvent("invoice.paid"), api);
  await handle(refunded(1000), api);
  let p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence], ["partly_refunded", 1000]);
  await handle(refunded(2400), api);
  await handle(refunded(1000), api);
  p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence], ["refunded", 2400]);
  assert.deepEqual([cancelled, (await rows())[0].status, await prisma.planNotice.count()], [[], "active", 1]);
});

test("a refund that arrives before its plan invoice is applied with the payment", async () => {
  const { api, cancelled } = stripe({ sub_p1: { status: "active" } }, { invoice: async (i) => invoice(i.id, { refundedPence: 2400 }) });
  await handle(refunded(2400), api);
  await handle(invoiceEvent("invoice.paid"), api);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence, cancelled], ["refunded", 2400, []]);
});

test("a second subscription for the same organisation is cancelled, refunded and kept as ended, and the app never hears of it", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { api, now, cancelled, refundedIntents } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", tier: "starter", created: made(2) } }, {
    invoice: async (i) => invoice(i.id, { subscriptionId: i.id === "in_p2" ? "sub_p2" : "sub_p1", paymentIntentId: i.id === "in_p2" ? "pi_p2" : "pi_p1" }),
  });
  await handle(completed({ payment_status: "paid" }), api);
  await handle(completed({ payment_status: "paid", subscription: "sub_p2" }), api);
  assert.deepEqual(cancelled, ["sub_p2"]);
  await handle(invoiceEvent("invoice.paid", "in_p2", "sub_p2"), api);
  assert.deepEqual(refundedIntents, ["pi_p2"]);
  // Once refunded, a repeat asks for no second refund, and the payment shows it.
  now.sub_p2 = { status: "ended", tier: "starter", created: made(2) };
  const again = stripe(now, { invoice: async (i) => invoice(i.id, { subscriptionId: "sub_p2", paymentIntentId: "pi_p2", refundedPence: 2400 }) });
  await handle(invoiceEvent("invoice.paid", "in_p2", "sub_p2"), again.api);
  await handle(deleted("sub_p2"), again.api);
  assert.deepEqual([again.refundedIntents, again.cancelled], [[], []]);

  const [kept, second] = await rows();
  assert.deepEqual([kept.stripeSubscriptionId, kept.status, kept.tier, kept.duplicateOf], ["sub_p1", "active", "team", null]);
  assert.deepEqual([second.stripeSubscriptionId, second.status, second.tier, second.duplicateOf], ["sub_p2", "ended", "starter", kept.id]);
  assert.deepEqual((await notices()).map((n) => [n.version, n.state.tier]), [[1, "team"]]);
  const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_p2" } });
  assert.deepEqual([p.planSubscriptionId, p.status, p.refundedPence], [second.id, "refunded", 2400]);
  assert.ok(warn.mock.calls.some((c) => c.arguments.join(" ").includes("sub_p2")));
});

test("a second subscription whose cancel failed is cancelled when Stripe sends the event again", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { api } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", created: made(2) } }, { cancelNow: async () => { throw new Error("Stripe can't be reached"); } });
  await handle(completed(), api);
  await assert.rejects(handle(updated("sub_p2"), api), /can't be reached/);
  const retry = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", created: made(2) } });
  await handle(updated("sub_p2"), retry.api);
  assert.deepEqual([retry.cancelled, await prisma.planNotice.count()], [["sub_p2"], 1]);
});

test("late events for a second subscription, after the kept one has ended, tell the app nothing", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { api, now } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", created: made(2) } });
  await handle(completed(), api);
  await handle(updated("sub_p2"), api);
  await handle(deleted(), api);
  now.sub_p2 = { status: "ended", created: made(2), email: "other@example.com", extraSeats: 3 };
  await handle(deleted("sub_p2"), api);
  await handle(updated("sub_p2"), api);
  assert.deepEqual((await notices()).map((n) => [n.version, n.state.status]), [[1, "active"], [2, "ended"]]);
  assert.equal((await rows()).find((r) => r.stripeSubscriptionId === "sub_p2")!.status, "ended");
});

test("a subscription first seen already ended, for an organisation that has had one, tells the app nothing", async () => {
  const { api } = stripe({ sub_p1: { status: "active" }, sub_p3: { status: "ended", created: made(3) } });
  await handle(completed(), api);
  await handle(deleted(), api);
  await handle(deleted("sub_p3"), api);
  assert.deepEqual((await rows()).map((r) => [r.stripeSubscriptionId, r.status]), [["sub_p1", "ended"], ["sub_p3", "ended"]]);
  assert.deepEqual((await notices()).map((n) => n.state.status), ["active", "ended"]);
});

test("of two subscriptions for one organisation the older is kept, even when the newer was stored first", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { api, cancelled, refundedIntents } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", tier: "starter", created: made(2) } }, {
    invoice: async (i) => invoice(i.id, { subscriptionId: i.id === "in_p2" ? "sub_p2" : "sub_p1", paymentIntentId: i.id === "in_p2" ? "pi_p2" : "pi_p1" }),
  });
  await handle(completed({ payment_status: "paid", subscription: "sub_p2" }), api);
  await handle(invoiceEvent("invoice.paid", "in_p2", "sub_p2"), api);
  const newer = (await rows())[0];
  assert.deepEqual([newer.stripeSubscriptionId, newer.tier, newer.version], ["sub_p2", "starter", 1]);

  await handle(completed({ payment_status: "paid" }), api);
  assert.deepEqual([cancelled, refundedIntents], [["sub_p2"], ["pi_p2"]]);
  const subs = await rows();
  assert.deepEqual(subs.map((s) => [s.stripeSubscriptionId, s.tier, s.status, s.version]), [["sub_p2", "starter", "ended", 1], ["sub_p1", "team", "active", 2]]);
  assert.equal(subs[0].duplicateOf, subs[1].id);
  assert.deepEqual((await notices()).map((n) => [n.version, n.state.tier, n.state.status]), [[1, "starter", "active"], [2, "team", "active"]]);
  // Its payment stays with it.
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_p2" } })).planSubscriptionId, newer.id);

  // The newer one's later events change nothing, and its payment isn't refunded twice.
  const again = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "ended", tier: "starter", created: made(2) } }, {
    invoice: async (i) => invoice(i.id, { subscriptionId: "sub_p2", paymentIntentId: "pi_p2", refundedPence: 2400 }),
  });
  for (const e of [deleted("sub_p2"), invoiceEvent("invoice.paid", "in_p2", "sub_p2"), updated("sub_p2")]) await handle(e, again.api);
  assert.deepEqual([again.cancelled, again.refundedIntents, await prisma.planNotice.count()], [[], [], 2]);
});

test("a slow answer from Stripe overtaken by a newer one never wins", async () => {
  const { api: base } = stripe({ sub_p1: { status: "active" } });
  await handle(completed(), base);
  // The first call's answer is the subscription as it was before a seat was added.
  let calls = 0;
  const api = fakeStripe({
    ...base,
    planSubscription: async (id) => {
      const first = ++calls === 1;
      if (first) await new Promise((done) => setTimeout(done, 300));
      return facts({ id, status: "active", extraSeats: first ? 0 : 1 });
    },
  });
  const slow = handle(updated(), api);
  await new Promise((done) => setTimeout(done, 50));
  await handle(updated(), api);
  await slow;
  const sub = (await rows())[0];
  assert.equal(sub.extraSeats, 1);
  assert.equal((await notices()).at(-1)!.state.seats, 4);
});

test("a trial second subscription is cancelled with nothing to refund", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { api, cancelled, refundedIntents } = stripe({ sub_p1: {}, sub_p2: { created: made(2) } });
  await handle(completed(), api);
  await handle(updated("sub_p2"), api);
  assert.deepEqual([cancelled, refundedIntents], [["sub_p2"], []]);
  assert.deepEqual((await rows()).map((r) => [r.stripeSubscriptionId, r.status]), [["sub_p1", "trialing"], ["sub_p2", "ended"]]);
  assert.equal(await prisma.planNotice.count(), 1);
});

test("an incomplete subscription (its first payment not through) is not stored, and blocks nothing", async () => {
  const { api, now, cancelled } = stripe({ sub_p1: { status: "incomplete" } });
  await handle(updated(), api);
  await handle(invoiceEvent("invoice.payment_failed"), api);
  assert.deepEqual([(await rows()).length, await prisma.planNotice.count(), await liveSubscription("pecc", "org_1")], [0, 0, null]);
  // Another subscription is taken meanwhile: it is the organisation's, and the incomplete one isn't cancelled.
  now.sub_p2 = { status: "active", created: made(2) };
  await handle(completed({ subscription: "sub_p2" }), api);
  await handle(updated(), api);
  assert.deepEqual((await rows()).map((r) => r.stripeSubscriptionId), ["sub_p2"]);
  assert.deepEqual(cancelled, []);
});

test("an incomplete subscription is stored once its payment goes through", async () => {
  const { api, now } = stripe({ sub_p1: { status: "incomplete" } });
  await handle(updated(), api);
  now.sub_p1 = { status: "active" };
  await handle(updated(), api);
  assert.deepEqual((await rows()).map((r) => [r.status, r.version]), [["active", 1]]);
});

test("a refund with no payment recorded yet asks Stripe nothing and changes nothing", async () => {
  const { api } = stripe({ sub_p1: { status: "active" } });
  await handle(refunded(2400), api);
  assert.deepEqual([api.calls, await prisma.payment.count(), await prisma.licence.count()], [[], 0, 0]);
});

test("a payment is new, a renewal, or a change charged pro rata; the first charge after a trial is new", async () => {
  const kinds: Record<string, "new" | "renewal" | "change"> = { in_trial: "new", in_first: "renewal", in_up: "change", in_next: "renewal" };
  const { api } = stripe({ sub_p1: { status: "active" } }, {
    invoice: async (i) => invoice(i.id, { kind: kinds[i.id], amountPence: i.id === "in_trial" ? 0 : 2400, paymentIntentId: `pi_${i.id}`, chargeId: `ch_${i.id}` }),
  });
  for (const id of Object.keys(kinds)) await handle(invoiceEvent("invoice.paid", id), api);
  const payments = await prisma.payment.findMany({ orderBy: { createdAt: "asc" } });
  assert.deepEqual(payments.map((p) => [p.stripeInvoiceId, p.kind]), [["in_first", "new"], ["in_up", "change"], ["in_next", "renewal"]]);
});

test("a tier missing from the plans table is an error, so that Stripe tries again", async () => {
  await prisma.plan.deleteMany({ where: { tier: "team" } });
  await assert.rejects(handle(completed(), stripe().api), /team/);
  const next: PlanScheduleFacts = { tier: "gone", interval: "month", extraSeats: 0, from: y2028 };
  await assert.rejects(handle(completed(), stripe({ sub_p1: { tier: "starter", scheduleId: "s" } }, { planSchedule: async () => next }).api), /gone/);
  assert.deepEqual([(await rows()).length, await prisma.planNotice.count()], [0, 0]);
});

test("subscribing again after the end: a new subscription whose versions follow the old one's", async () => {
  const { api, now } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active" } });
  await handle(completed(), api);
  now.sub_p1 = { status: "cancelling" };
  await handle(updated(), api);
  await handle(deleted(), api);
  await handle(completed({ subscription: "sub_p2" }), api);
  // A late event for the old one tells the app nothing.
  now.sub_p1 = { status: "ended", email: "" };
  await handle(deleted(), stripe(now).api);
  const subs = await rows();
  assert.deepEqual(subs.map((s) => [s.stripeSubscriptionId, s.status, s.version]), [["sub_p1", "ended", 3], ["sub_p2", "active", 4]]);
  assert.deepEqual((await notices()).map((n) => [n.version, n.state.status]), [[1, "active"], [2, "cancelling"], [3, "ended"], [4, "active"]]);
});

test("an invoice without the subscription's details is routed by the subscription", async () => {
  const { api } = stripe({ sub_p1: { status: "active" } }, {
    subscription: async (id) => ({ id, customerId: "cus_p1", app: "pecc", claim: null, partner: null, offer: null, place: null, email: "", renewal: "active", periodEnd: y2028, pricePence: null, periodDays: null }),
  });
  await handle(invoiceEvent("invoice.paid", "in_p1", "sub_p1", undefined), api);
  assert.deepEqual([(await rows()).length, await prisma.payment.count(), await prisma.licence.count()], [1, 1, 0]);
});

test("a plan app's event not marked as a plan, or a plan event for a licence app, is ignored", async (t) => {
  t.mock.method(console, "warn", () => {});
  const licenceKind = { ...meta, kind: "licence" };
  const { api } = stripe({ sub_p1: { kind: "licence" } });
  for (const e of [completed({ metadata: licenceKind }), updated("sub_p1", licenceKind), invoiceEvent("invoice.paid", "in_p1", "sub_p1", licenceKind)]) await handle(e, api);
  const audio = stripe({ sub_p1: { app: "inziteaudio" } }).api;
  for (const e of [completed({ metadata: { ...meta, app: "inziteaudio" } }), updated("sub_p1", { ...meta, app: "inziteaudio" })]) await handle(e, audio);
  assert.deepEqual([(await rows()).length, await prisma.licence.count(), await prisma.payment.count(), await prisma.planNotice.count()], [0, 0, 0, 0]);
});

test("a plan subscription with no organisation is ignored", async (t) => {
  t.mock.method(console, "warn", () => {});
  await handle(completed(), stripe({ sub_p1: { account: null } }).api);
  assert.equal((await rows()).length, 0);
});

test("a Stripe or database failure is passed on, so that Stripe tries again", async () => {
  const down = stripe({}, { planSubscription: async () => { throw new Error("Stripe can't be reached"); } }).api;
  await assert.rejects(handle(completed(), down), /can't be reached/);
  const bad = stripe({ sub_p1: { periodEnd: new Date(NaN) } }).api;
  await assert.rejects(handle(completed(), bad));
  assert.deepEqual([(await rows()).length, await prisma.planNotice.count()], [0, 0]);
});

test("a second subscription's payment is refunded however its invoice and the older one's checkout interleave", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const slow of ["sub_p1", "sub_p2"]) {
    await prisma.planNotice.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.planSubscription.deleteMany();
    const now = { sub_p1: { status: "active" as const }, sub_p2: { status: "active" as const, tier: "starter", created: made(2) } };
    const refundedIntents: string[] = [];
    const first = stripe(now, { invoice: async (i) => invoice(i.id, { subscriptionId: "sub_p2", paymentIntentId: "pi_p2", chargeId: "ch_p2" }) });
    await handle(completed({ subscription: "sub_p2" }), first.api);
    // One event's first look at Stripe is slow, so the other one gets to the organisation first.
    let delayed = false;
    const api = fakeStripe({
      ...first.api,
      planSubscription: async (id) => {
        if (id === slow && !delayed) {
          delayed = true;
          await new Promise((done) => setTimeout(done, 200));
        }
        return facts({ id, ...now[id as keyof typeof now] });
      },
      refund: async (pi) => void refundedIntents.push(pi),
    });
    await Promise.all([handle(invoiceEvent("invoice.paid", "in_p2", "sub_p2"), api), handle(completed({ payment_status: "paid" }), api)]);
    assert.deepEqual(refundedIntents, ["pi_p2"], `slow: ${slow}`);
    const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_p2" } });
    const kept = await liveSubscription("pecc", "org_1");
    assert.equal(kept?.stripeSubscriptionId, "sub_p1");
    assert.notEqual(p.planSubscriptionId, kept!.id);
  }
});

test("a refund made while its invoice was being recorded is applied, and the plan goes on", async () => {
  const { api, cancelled } = stripe({ sub_p1: { status: "active" } }, {
    charge: async (id) => ({ id, paymentIntentId: "pi_p1", amountPence: 2400, refundedPence: 2400 }),
  });
  await handle(invoiceEvent("invoice.paid"), api);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence, cancelled, (await rows())[0].status], ["refunded", 2400, [], "active"]);
});

test("a subscription never paid for that ends tells the app nothing and uses up no trial", async () => {
  const { api, now } = stripe({ sub_p1: { status: "incomplete" } });
  await handle(updated(), api);
  now.sub_p1 = { status: "ended" };
  await handle(updated(), api);
  await handle(deleted(), api);
  assert.deepEqual([(await rows()).length, await prisma.planNotice.count(), await hasSubscribed("pecc", "org_1")], [0, 0, false]);
});

test("a paid subscription first seen already ended is stored as ended, with its payment, and uses up the trial", async () => {
  const { api } = stripe({ sub_p1: { status: "ended" } });
  // Its Checkout, delayed, finds nothing paid to store; the invoice then brings the money.
  await handle(completed({ payment_status: "paid" }), api);
  await handle(invoiceEvent("invoice.paid"), api);
  await handle(invoiceEvent("invoice.paid"), api);
  await handle(deleted(), api);
  const subs = await rows();
  const payments = await prisma.payment.findMany();
  assert.deepEqual(subs.map((s) => [s.status, s.duplicateOf]), [["ended", null]]);
  assert.deepEqual(payments.map((p) => [p.planSubscriptionId, p.amountPence, p.kind]), [[subs[0].id, 2400, "new"]]);
  assert.deepEqual((await notices()).map((n) => n.state.status), ["ended"]);
  assert.equal(await hasSubscribed("pecc", "org_1"), true);

  // A refund that comes later finds the payment.
  await handle(refunded(2400), api);
  assert.equal((await prisma.payment.findFirstOrThrow()).status, "refunded");
});

test("a takeover that runs out of time under the locks stops before calling Stripe again, changes nothing, and works when sent again", async (t) => {
  t.mock.method(console, "warn", () => {});
  const realNow = Date.now.bind(Date);
  let skew = 0, slow = false;
  t.mock.method(Date, "now", () => realNow() + skew);
  const { api, cancelled, refundedIntents } = stripe({ sub_p1: { status: "active" }, sub_p2: { status: "active", tier: "starter", created: made(2) } }, {
    invoice: async (i) => invoice(i.id, { subscriptionId: "sub_p2", paymentIntentId: "pi_p2" }),
  });
  await handle(completed({ payment_status: "paid", subscription: "sub_p2" }), api);
  await handle(invoiceEvent("invoice.paid", "in_p2", "sub_p2"), api);
  const before = await rows();

  // Reading the stored (newer) subscription takes 20 seconds: no time is left to cancel it.
  const planSubscription = api.planSubscription;
  api.planSubscription = async (id) => {
    if (slow && id === "sub_p2") skew += 20_000;
    return planSubscription(id);
  };
  slow = true;
  await assert.rejects(handle(completed({ payment_status: "paid" }), api), /Out of time under the locks/);
  assert.deepEqual([cancelled, refundedIntents], [[], []]);
  assert.deepEqual(await rows(), before);

  slow = false;
  await handle(completed({ payment_status: "paid" }), api);
  assert.deepEqual([cancelled, refundedIntents], [["sub_p2"], ["pi_p2"]]);
  assert.deepEqual((await rows()).map((s) => [s.stripeSubscriptionId, s.status]), [["sub_p2", "ended"], ["sub_p1", "active"]]);
});

test("only the first paid invoice is new, even side by side, or when it is an upgrade during a trial", async () => {
  const kinds: Record<string, "new" | "renewal" | "change"> = { in_trial: "new", in_up: "change", in_more: "change", in_next: "renewal" };
  const { api } = stripe({ sub_p1: { status: "active" } }, {
    invoice: async (i) => invoice(i.id, { kind: kinds[i.id], amountPence: i.id === "in_trial" ? 0 : 2400, paymentIntentId: `pi_${i.id}`, chargeId: `ch_${i.id}` }),
  });
  await handle(invoiceEvent("invoice.paid", "in_trial"), api);
  await handle(invoiceEvent("invoice.paid", "in_up"), api);
  await Promise.all(["in_more", "in_next"].map((id) => handle(invoiceEvent("invoice.paid", id), api)));
  const payments = Object.fromEntries((await prisma.payment.findMany()).map((p) => [p.stripeInvoiceId, p.kind]));
  assert.deepEqual(payments, { in_up: "new", in_more: "change", in_next: "renewal" });

  await prisma.payment.deleteMany();
  await Promise.all(["in_more", "in_next"].map((id) => handle(invoiceEvent("invoice.paid", id), api)));
  assert.equal((await prisma.payment.findMany()).filter((p) => p.kind === "new").length, 1);
});

test("the state counts included users and extra seats, in seconds", () => {
  const sub = {
    app: "pecc", account: "org_1", tier: "team", interval: "year", extraSeats: 1, status: "active", currentPeriodEnd: y2028,
    pendingTier: "starter", pendingInterval: null, pendingExtraSeats: null, pendingFrom: y2028, version: 7,
  } as Parameters<typeof planState>[0];
  const [starter, team] = plans as Parameters<typeof planState>[1][];
  const { issued, ...state } = planState(sub, team, starter);
  assert.equal(typeof issued, "number");
  assert.deepEqual(state, {
    app: "pecc", account: "org_1", tier: "team", interval: "year", seats: 4, status: "active", currentPeriodEnd: y2028.getTime() / 1000,
    pendingTier: "starter", pendingInterval: null, pendingSeats: 2, pendingFrom: y2028.getTime() / 1000, version: 7,
  });
});
