import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import type Stripe from "stripe";

import { issue } from "../src/lib/licensing";
import { deliverKey, keyEmail, type KeyMail } from "../src/lib/payments/key-email";
import type { InvoiceFacts, SubscriptionFacts } from "../src/lib/payments/stripe";
import { handleEvent } from "../src/lib/payments/webhook";
import { prisma } from "../src/lib/prisma";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

beforeEach(async () => {
  await prisma.payment.deleteMany();
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

const y2028 = new Date("2028-01-01T00:00:00Z"), y2029 = new Date("2029-01-01T00:00:00Z");

const event = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
const session = (extra: object = {}) =>
  event("checkout.session.completed", { mode: "subscription", payment_status: "paid", subscription: "sub_1", customer_details: { email: "session@example.com" }, ...extra });
const paid = (id = "in_1") => event("invoice.paid", { id });
const refunded = (amount_refunded: number, extra: object = {}) =>
  event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 1199, amount_refunded, ...extra });

const subFacts = (extra: Partial<SubscriptionFacts> = {}): SubscriptionFacts =>
  ({ id: "sub_1", customerId: "cus_1", app: "inziteaudio", email: "a@example.com", renewal: "active", periodEnd: y2028, ...extra });
const invoiceFacts = (id: string, extra: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  id, subscriptionId: "sub_1", paymentIntentId: "pi_1", chargeId: "ch_1", email: "invoice@example.com",
  amountPence: 1199, taxPence: 200, country: "GB", currency: "gbp", kind: "new", periodEnd: y2028, ...extra,
});
/** in_1 pays for the first year, in_2 for the second. */
const twoYears = async (invoice: Stripe.Invoice) =>
  invoice.id === "in_2"
    ? invoiceFacts("in_2", { kind: "renewal", periodEnd: y2029, paymentIntentId: "pi_2", chargeId: "ch_2" })
    : invoiceFacts(invoice.id);

function recorder() {
  const sent: [string, KeyMail][] = [];
  return { sent, send: async (to: string, mail: KeyMail) => void sent.push([to, mail]) };
}

const licence = () => prisma.licence.findUniqueOrThrow({ where: { reference: "sub_1" } });
const counts = async () => [await prisma.licence.count(), await prisma.payment.count()];

async function assertBought(sent: [string, KeyMail][]) {
  assert.deepEqual(await counts(), [1, 1]);
  const l = await licence();
  assert.deepEqual(
    [l.app, l.email, l.note, l.expiresAt, l.renewal, l.renewsAt, l.stripeCustomerId, l.stripeSubscriptionId, l.keyEmailError],
    ["inziteaudio", "a@example.com", "Stripe", y2028, "active", y2028, "cus_1", "sub_1", ""],
  );
  assert.ok(l.keyEmailedAt);
  const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_1" } });
  assert.deepEqual(
    [p.app, p.licenceId, p.stripePaymentIntentId, p.stripeChargeId, p.email, p.amountPence, p.taxPence, p.country, p.currency, p.kind, p.status, p.refundedPence],
    ["inziteaudio", l.id, "pi_1", "ch_1", "a@example.com", 1199, 200, "GB", "gbp", "new", "paid", 0],
  );
  assert.equal(sent.length, 1);
  const [to, mail] = sent[0];
  assert.equal(to, "a@example.com");
  assert.ok(mail.key.endsWith(l.keyEnd));
  assert.deepEqual(
    [mail.appName, mail.maxDevices, mail.renewsAt, mail.supportUrl],
    ["InziteAudio", 2, y2028, "https://apps.inzite.com/audio/support"],
  );
}

for (const [name, events] of [
  ["checkout then invoice", [session(), paid()]],
  ["invoice then checkout", [paid(), session()]],
  ["each event twice", [session(), session(), paid(), paid()]],
] as const) {
  test(`${name}: one licence, one payment, one key email`, async () => {
    const api = fakeStripe(), { sent, send } = recorder();
    for (const e of events) await handleEvent(e, api, send);
    await assertBought(sent);
  });
}

test("both events at the same time: one licence, one payment, one key email", async () => {
  for (let i = 0; i < 10; i++) {
    await prisma.payment.deleteMany();
    await prisma.licence.deleteMany();
    const api = fakeStripe(), { sent, send } = recorder();
    await Promise.all([session(), paid(), paid(), session()].map((e) => handleEvent(e, api, send)));
    await assertBought(sent);
  }
});

test("the paid period replaces the length a new licence starts with", async () => {
  const soon = new Date("2027-02-01T00:00:00Z"), { send } = recorder();
  await handleEvent(paid(), fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { periodEnd: soon }) }), send);
  assert.deepEqual([(await licence()).expiresAt, (await licence()).renewsAt], [soon, soon]);
});

test("the email comes from the event when the subscription has none", async () => {
  const api = fakeStripe({ subscription: async () => subFacts({ email: "" }), invoice: async (i) => invoiceFacts(i.id) });
  for (const [e, expected] of [[session(), "session@example.com"], [paid(), "invoice@example.com"]] as const) {
    await prisma.payment.deleteMany();
    await prisma.licence.deleteMany();
    const { sent, send } = recorder();
    await handleEvent(e, api, send);
    assert.deepEqual([sent[0][0], (await licence()).email], [expected, expected]);
  }
});

test("an older invoice after a newer one never moves the expiry back", async () => {
  const api = fakeStripe({ invoice: twoYears }), { sent, send } = recorder();
  for (const id of ["in_1", "in_2", "in_1"]) await handleEvent(paid(id), api, send);
  // A late checkout event carries the first period too.
  await handleEvent(session(), api, send);
  const l = await licence();
  assert.deepEqual([l.expiresAt, l.renewsAt, sent.length, await counts()], [y2029, y2029, 1, [1, 2]]);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_2" } })).kind, "renewal");
});

test("an invoice gives only the period it paid for, not the one the subscription has moved on to", async () => {
  const api = fakeStripe({ subscription: async () => subFacts({ periodEnd: y2029, renewal: "past_due" }) });
  const { send } = recorder();
  await handleEvent(session(), api, send);
  assert.deepEqual(await counts(), [0, 0]);
  await handleEvent(paid(), api, send);
  const l = await licence();
  assert.deepEqual([l.expiresAt, l.renewal], [y2028, "past_due"]);
});

test("a full refund revokes and cancels, and a later renewal leaves it revoked", async () => {
  const api = fakeStripe({ invoice: twoYears }), { send } = recorder();
  await handleEvent(paid("in_1"), api, send);
  await handleEvent(refunded(1199), api, send);
  await handleEvent(refunded(1199), api, send);
  let l = await licence();
  assert.deepEqual([l.isRevoked, l.renewal], [true, "ended"]);
  const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_1" } });
  assert.deepEqual([p.status, p.refundedPence], ["refunded", 1199]);
  assert.ok(api.calls.includes("cancelNow"));
  // The fake still calls the subscription active, as Stripe would if cancelling had failed.
  await handleEvent(paid("in_2"), api, send);
  await handleEvent(event("customer.subscription.updated", { id: "sub_1" }), api, send);
  l = await licence();
  assert.deepEqual([l.isRevoked, l.renewal], [true, "ended"]);
});

test("a refund is found by the payment intent", async () => {
  const cancelled: string[] = [];
  const api = fakeStripe({ cancelNow: async (id) => void cancelled.push(id) });
  await handleEvent(paid(), api, recorder().send);
  await handleEvent(refunded(1199, { id: "ch_other" }), api, recorder().send);
  assert.equal((await licence()).isRevoked, true);
  assert.deepEqual(cancelled, ["sub_1"]);
});

test("a cancel that fails is passed on, with the refund recorded, and done when Stripe tries again", async () => {
  await handleEvent(paid(), fakeStripe(), recorder().send);
  const down = fakeStripe({ cancelNow: async () => { throw new Error("Stripe can't be reached"); } });
  await assert.rejects(handleEvent(refunded(1199), down, recorder().send), /can't be reached/);
  const l = await licence(), p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([l.isRevoked, l.renewal, p.status, p.refundedPence], [true, "ended", "refunded", 1199]);
  const cancelled: string[] = [];
  await handleEvent(refunded(1199), fakeStripe({ cancelNow: async (id) => void cancelled.push(id) }), recorder().send);
  assert.deepEqual(cancelled, ["sub_1"]);
});

test("a partial refund is noted and nothing else, and an older one changes nothing", async () => {
  const api = fakeStripe();
  await handleEvent(paid(), api, recorder().send);
  await handleEvent(refunded(500), api, recorder().send);
  await handleEvent(refunded(300), api, recorder().send);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence], ["partly_refunded", 500]);
  assert.equal((await licence()).isRevoked, false);
  assert.ok(!api.calls.includes("cancelNow"));
});

test("a refund of something else does nothing", async () => {
  const api = fakeStripe();
  await handleEvent(paid(), api, recorder().send);
  await handleEvent(refunded(1199, { id: "ch_x", payment_intent: "pi_x" }), api, recorder().send);
  await handleEvent(refunded(1199, { id: "ch_x", payment_intent: null }), api, recorder().send);
  assert.equal((await licence()).isRevoked, false);
  assert.equal((await prisma.payment.findFirstOrThrow()).status, "paid");
});

test("other products on the same Stripe account are left alone", async () => {
  for (const app of [null, "nothing"]) {
    const api = fakeStripe({ subscription: async () => subFacts({ app }) }), { sent, send } = recorder();
    for (const e of [
      session(), paid(), refunded(1199),
      event("invoice.payment_failed", { parent: { subscription_details: { subscription: "sub_1" } } }),
      event("customer.subscription.updated", { id: "sub_1" }),
      event("customer.subscription.deleted", { id: "sub_1" }),
    ]) await handleEvent(e, api, send);
    assert.deepEqual([await counts(), sent.length], [[0, 0], 0]);
  }
});

test("unpaid or one-off checkouts and invoices without a subscription do nothing", async () => {
  const api = fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { subscriptionId: null }) });
  const { sent, send } = recorder();
  for (const e of [session({ mode: "payment" }), session({ payment_status: "unpaid" }), paid(), event("customer.created", { id: "cus_1" })])
    await handleEvent(e, api, send);
  assert.deepEqual([await counts(), sent.length], [[0, 0], 0]);
});

test("a key email that fails is recorded, and the licence stays", async (t) => {
  t.mock.method(console, "error", () => {});
  await handleEvent(session(), fakeStripe(), async () => { throw new Error("mail is down"); });
  const l = await licence();
  assert.deepEqual([l.keyEmailedAt, l.keyEmailError], [null, "mail is down"]);
  // Sent again later, as the admin panel will.
  const { sent, send } = recorder();
  assert.equal(await deliverKey(l.id, "IA-AAAAA", send), true);
  assert.equal(sent[0][1].key, "IA-AAAAA");
  assert.deepEqual([(await licence()).keyEmailError, (await licence()).keyEmailedAt !== null], ["", true]);
  assert.equal(await deliverKey(l.id, "IA-AAAAA", async () => { throw new Error(); }), false);
  assert.equal((await licence()).keyEmailedAt, null);
  assert.ok((await licence()).keyEmailError);
});

test("the key is still sent if the work after making the licence fails", async () => {
  const { sent, send } = recorder();
  // Stripe's answer can't be stored, so the update that follows issue() throws.
  const api = fakeStripe({ subscription: async () => subFacts({ customerId: 5 as unknown as string }) });
  await assert.rejects(handleEvent(session(), api, send));
  assert.equal(sent.length, 1);
  // Stripe tries again, and the licence gets its period.
  await handleEvent(session(), fakeStripe(), send);
  assert.deepEqual([(await licence()).expiresAt, sent.length, await counts()], [y2028, 1, [1, 0]]);
});

test("a database failure is passed on, so that Stripe tries again", async () => {
  const api = fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { amountPence: "lots" as unknown as number }) });
  await assert.rejects(handleEvent(paid(), api, recorder().send));
});

test("the renewal state follows Stripe as it is now, and ended stays ended", async () => {
  await handleEvent(session(), fakeStripe(), recorder().send);
  const at = (renewal: SubscriptionFacts["renewal"]) => fakeStripe({ subscription: async () => subFacts({ renewal }) });
  const state = async (e: Stripe.Event, api = fakeStripe()) => {
    await handleEvent(e, api, recorder().send);
    return (await licence()).renewal;
  };
  const failed = event("invoice.payment_failed", { parent: { subscription_details: { subscription: "sub_1" } } });
  const updated = event("customer.subscription.updated", { id: "sub_1", cancel_at_period_end: true });
  const deleted = event("customer.subscription.deleted", { id: "sub_1" });
  assert.equal(await state(updated, at("cancelling")), "cancelling");
  assert.equal(await state(failed, at("past_due")), "past_due");
  // Delivered late, after the retry had succeeded.
  assert.equal(await state(failed, at("active")), "active");
  assert.equal(await state(deleted), "ended");
  assert.equal(await state(updated, at("active")), "ended");
  assert.equal(await state(paid(), at("active")), "ended");
});

test("licences made by hand are not touched", async () => {
  const { id } = await issue({ app: "inziteaudio", email: "hand@example.com" });
  const before = await prisma.licence.findUniqueOrThrow({ where: { id } });
  for (const e of [session(), paid(), refunded(1199)]) await handleEvent(e, fakeStripe(), recorder().send);
  assert.deepEqual(await prisma.licence.findUniqueOrThrow({ where: { id } }), before);
});

test("issue() twice at once with one reference makes one licence and one key", async () => {
  for (let i = 0; i < 10; i++) {
    await prisma.licence.deleteMany();
    const order = { app: "inziteaudio", email: "a@example.com", reference: "sub_1" };
    const made = await Promise.all([issue(order), issue(order), issue(order)]);
    assert.equal(made.filter((m) => m.key).length, 1);
    assert.equal(new Set(made.map((m) => m.id)).size, 1);
  }
});

test("the key email says what the buyer needs", () => {
  const mail: KeyMail = {
    appName: "InziteAudio", key: "IA-ABCDE-FGHJK", maxDevices: 2, renewsAt: y2028,
    portalUrl: "https://billing.example.com/p/login", supportUrl: "https://apps.inzite.com/audio/support",
  };
  const address = { from: "shop@example.com", to: "a@example.com" };
  const { subject, text, to, html } = keyEmail(mail, address);
  assert.deepEqual([subject, to, html], ["Your InziteAudio licence key", "a@example.com", undefined]);
  for (const part of ["IA-ABCDE-FGHJK", "2 Macs", "1 January 2028", mail.portalUrl!, mail.supportUrl]) assert.ok(String(text).includes(part), part);
  const plain = String(keyEmail({ ...mail, maxDevices: 1, renewsAt: null, portalUrl: null }, address).text);
  assert.match(plain, /1 Mac\b/);
  assert.doesNotMatch(plain, /renews|null|billing/);
});
