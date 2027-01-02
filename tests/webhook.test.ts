import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import type Stripe from "stripe";

import { apps } from "../src/lib/apps";
import { check, issue } from "../src/lib/licensing";
import { hashToken, spendLink, viewPurchase } from "../src/lib/licensing/key-link";
import { deliverKey, type Mailer } from "../src/lib/payments/key-email";
import type { InvoiceFacts, SubscriptionFacts } from "../src/lib/payments/stripe";
import { RENEWAL_MARGIN_DAYS } from "../src/lib/payments/interval";
import { handleEvent } from "../src/lib/payments/webhook";
import { prisma } from "../src/lib/prisma";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.KEY_LINK_SECRET = randomBytes(32).toString("base64");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

beforeEach(async () => {
  await prisma.payment.deleteMany();
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

const y2028 = new Date("2028-01-01T00:00:00Z"), y2029 = new Date("2029-01-01T00:00:00Z");
/** When a licence paid up to this moment ends: a little later, as a renewal is charged after its period starts. */
const endsAfter = (paidTo: Date) => new Date(paidTo.getTime() + 2 * 24 * 3600_000);

const event = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
const session = (extra: object = {}) =>
  event("checkout.session.completed", { mode: "subscription", payment_status: "paid", subscription: "sub_1", customer_details: { email: "session@example.com" }, ...extra });
const paid = (id = "in_1") => event("invoice.paid", { id });
const refunded = (amount_refunded: number, extra: object = {}) =>
  event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount: 1199, amount_refunded, ...extra });

const subFacts = (extra: Partial<SubscriptionFacts> = {}): SubscriptionFacts =>
  ({ id: "sub_1", customerId: "cus_1", app: "inziteaudio", claim: null, partner: null, offer: null, place: null, email: "a@example.com", renewal: "active", periodEnd: y2028, pricePence: 999, periodDays: 365, ...extra });
const invoiceFacts = (id: string, extra: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  id, subscriptionId: "sub_1", paymentIntentId: "pi_1", chargeId: "ch_1", email: "invoice@example.com",
  amountPence: 1199, taxPence: 200, country: "GB", currency: "gbp", kind: "new", periodEnd: y2028, refundedPence: 0, ...extra,
});
/** in_1 pays for the first year, in_2 for the second. */
const twoYears = async (invoice: Stripe.Invoice) =>
  invoice.id === "in_2"
    ? invoiceFacts("in_2", { kind: "renewal", periodEnd: y2029, paymentIntentId: "pi_2", chargeId: "ch_2" })
    : invoiceFacts(invoice.id);

function recorder() {
  const sent: [string, Mail][] = [];
  return { sent, send: async (to: string, mail: Mail) => void sent.push([to, mail]) };
}
type Mail = Parameters<Mailer>[1];
const token = (mail: Mail) => mail.text.match(/audio\.inzite\.com\/key\/([A-Za-z0-9_-]+)/)![1];

const licence = () => prisma.licence.findUniqueOrThrow({ where: { reference: "sub_1" } });
/** The revoked notice is sent after the event is answered, so it is waited for. */
async function revokedNotices() {
  const where = { kind: "revoked" };
  for (let i = 0; i < 200 && !(await prisma.licenceNotice.count({ where })); i++) await new Promise((done) => setTimeout(done, 10));
  return prisma.licenceNotice.count({ where });
}
const disputed = (type: string, extra: object = {}) => event(`charge.dispute.${type}`, { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", amount: 1199, ...extra });
const counts = async () => [await prisma.licence.count(), await prisma.payment.count()];

async function assertBought(sent: [string, Mail][]) {
  assert.deepEqual(await counts(), [1, 1]);
  const l = await licence();
  assert.deepEqual(
    [l.app, l.email, l.note, l.expiresAt, l.renewal, l.renewsAt, l.stripeCustomerId, l.stripeSubscriptionId, l.keyEmailError],
    ["inziteaudio", "a@example.com", "Stripe", endsAfter(y2028), "active", y2028, "cus_1", "sub_1", ""],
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
  assert.equal(mail.subject, "Your InziteAudio licence");
  for (const part of ["2 Macs", "1 January 2028", "Help: https://audio.inzite.com/support"]) assert.ok(mail.text.includes(part), part);
  const { key } = (await spendLink(token(mail)))!;
  assert.ok(key.endsWith(l.keyEnd));
  assert.ok(!`${mail.subject}\n${mail.text}`.includes(key));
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
  assert.deepEqual([(await licence()).expiresAt, (await licence()).renewsAt], [endsAfter(soon), soon]);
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
  assert.deepEqual([l.expiresAt, l.renewsAt, sent.length, await counts()], [endsAfter(y2029), y2029, 1, [1, 2]]);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: "in_2" } })).kind, "renewal");
});

test("an invoice gives only the period it paid for, not the one the subscription has moved on to", async () => {
  const api = fakeStripe({ subscription: async () => subFacts({ periodEnd: y2029, renewal: "past_due" }) });
  const { send } = recorder();
  await handleEvent(session(), api, send);
  assert.deepEqual(await counts(), [0, 0]);
  await handleEvent(paid(), api, send);
  const l = await licence();
  assert.deepEqual([l.expiresAt, l.renewal], [endsAfter(y2028), "past_due"]);
});

test("a full refund revokes and cancels, and a later renewal leaves it revoked", async () => {
  const api = fakeStripe({ invoice: twoYears }), { sent, send } = recorder();
  await handleEvent(paid("in_1"), api, send);
  await handleEvent(refunded(1199), api, send);
  await handleEvent(refunded(1199), api, send);
  assert.equal(await revokedNotices(), 1);
  assert.deepEqual(sent.map(([, mail]) => mail.subject), ["Your InziteAudio licence", "Your InziteAudio key has been stopped"]);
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
  assert.equal(await revokedNotices(), 1);
  assert.equal((await licence()).isRevoked, true);
  assert.deepEqual(cancelled, ["sub_1"]);
});

test("a cancel that fails is passed on, with the refund recorded, and done when Stripe tries again", async () => {
  await handleEvent(paid(), fakeStripe(), recorder().send);
  const down = fakeStripe({ cancelNow: async () => { throw new Error("Stripe can't be reached"); } });
  await assert.rejects(handleEvent(refunded(1199), down, recorder().send), /can't be reached/);
  assert.equal(await revokedNotices(), 1);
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
  assert.equal((await spendLink(token(sent[0][1])))?.key, "IA-AAAAA");
  assert.deepEqual([(await licence()).keyEmailError, (await licence()).keyEmailedAt !== null], ["", true]);
  assert.equal(await deliverKey(l.id, "IA-AAAAA", async () => { throw new Error(); }), false);
  assert.equal((await licence()).keyEmailedAt, null);
  assert.ok((await licence()).keyEmailError);
});

test("the browser that bought can see the key, with or without the email", async (t) => {
  t.mock.method(console, "error", () => {});
  const bought = "b".repeat(43), api = fakeStripe({ subscription: async () => subFacts({ claim: hashToken(bought) }), invoice: async () => invoiceFacts("in_1") });
  assert.deepEqual(await viewPurchase(bought), { state: "waiting" });
  // By the time the mail server is asked, the page can already show it.
  let during = "";
  await handleEvent(session(), api, async () => {
    during = (await viewPurchase(bought)).state;
    throw new Error("mail is down");
  });
  assert.equal(during, "ready");
  await handleEvent(paid(), api, recorder().send);
  assert.equal(await prisma.keyLink.count(), 2);
  const made = (await spendLink(bought))!;
  assert.ok("pass" in (await check({ app: apps.inziteaudio, device: "0".repeat(64), nonce: "abcdefghijklmnop", key: made.key })));
  assert.deepEqual(await viewPurchase(bought), { state: "gone" });
  assert.equal(await spendLink(bought), null);
});

test("a second purchase with the same claim still gets its key by email", async (t) => {
  t.mock.method(console, "error", () => {});
  const claim = hashToken("b".repeat(43)), { sent, send } = recorder();
  const api = fakeStripe({ subscription: async (id) => subFacts({ id, claim }) });
  await handleEvent(session(), api, send);
  await handleEvent(session({ subscription: "sub_2" }), api, send);
  assert.equal(await prisma.licence.count(), 2);
  assert.equal(sent.length, 2);
  for (const [, mail] of sent) assert.ok(await spendLink(token(mail)));
});

test("a partner's share is kept with the first payment, and never with a renewal", async () => {
  await prisma.partner.deleteMany();
  const { id } = await prisma.partner.create({ data: { name: "Pod", code: "POD", discountPercent: 10, sharePercent: 20, pageToken: "t" } });
  const api = fakeStripe({ subscription: async () => subFacts({ partner: { id, sharePence: 270 } }), invoice: twoYears });
  await handleEvent(paid("in_1"), api, recorder().send);
  await handleEvent(paid("in_2"), api, recorder().send);
  const kept = await prisma.payment.findMany({ orderBy: { stripeInvoiceId: "asc" } });
  assert.deepEqual(kept.map((p) => [p.partnerId, p.partnerSharePence, p.partnerPaidPence]), [[id, 270, null], [null, null, null]]);
});

test("a payment from a partner who isn't known is still recorded", async () => {
  const api = fakeStripe({ subscription: async () => subFacts({ partner: { id: "gone", sharePence: 270 } }), invoice: async () => invoiceFacts("in_1") });
  await handleEvent(paid(), api, recorder().send);
  assert.equal((await prisma.payment.findFirstOrThrow()).partnerId, null);
});

test("a full refund ends the buyer's own link too", async () => {
  const bought = "b".repeat(43), { send } = recorder();
  const api = fakeStripe({ subscription: async () => subFacts({ claim: hashToken(bought) }), invoice: async () => invoiceFacts("in_1") });
  await handleEvent(paid(), api, send);
  await handleEvent(refunded(1199), api, send);
  assert.equal((await viewPurchase(bought)).state, "gone");
  assert.equal(await spendLink(bought), null);
  await revokedNotices();
});

test("the key is still sent if the work after making the licence fails", async () => {
  const { sent, send } = recorder();
  // Stripe's answer can't be stored, so the update that follows issue() throws.
  const api = fakeStripe({ subscription: async () => subFacts({ customerId: 5 as unknown as string }) });
  await assert.rejects(handleEvent(session(), api, send));
  assert.equal(sent.length, 1);
  // Stripe tries again, and the licence gets its period.
  await handleEvent(session(), fakeStripe(), send);
  assert.deepEqual([(await licence()).expiresAt, sent.length, await counts()], [endsAfter(y2028), 1, [1, 0]]);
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

test("the margin is two days", () => {
  assert.equal(RENEWAL_MARGIN_DAYS, 2);
});

test("a licence still works while a renewal is being charged, and the payment moves its end on", async () => {
  const api = fakeStripe({ invoice: twoYears }), { sent, send } = recorder();
  await handleEvent(paid("in_1"), api, send);
  const { key } = (await spendLink(token(sent[0][1])))!;
  const ask = () => check({ app: apps.inziteaudio, device: "a".repeat(64), nonce: "abcdefghijklmnop", key }, new Date(y2028.getTime() + 3600_000));
  assert.ok("pass" in (await ask()), "an hour after the period end, before invoice.paid");
  await handleEvent(paid("in_2"), api, send);
  const l = await licence();
  assert.deepEqual([l.expiresAt, l.renewsAt], [endsAfter(y2029), y2029]);
});

test("a full refund that arrives before its invoice still revokes and cancels once", async () => {
  const api = fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { refundedPence: 1199 }) }), { sent, send } = recorder();
  await handleEvent(refunded(1199), api, send);
  assert.deepEqual([await counts(), api.calls], [[0, 0], []]);
  await handleEvent(paid(), api, send);
  assert.equal(await revokedNotices(), 1);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence], ["refunded", 1199]);
  const l = await licence();
  assert.deepEqual([l.isRevoked, l.renewal], [true, "ended"]);
  assert.equal(api.calls.filter((c) => c === "cancelNow").length, 1);
  assert.equal(sent.filter(([, mail]) => mail.subject.endsWith("has been stopped")).length, 1);
});

test("a partial refund that arrives before its invoice is noted on the payment", async () => {
  const api = fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { refundedPence: 500 }) });
  await handleEvent(paid(), api, recorder().send);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence, (await licence()).isRevoked], ["partly_refunded", 500, false]);
  assert.ok(!api.calls.includes("cancelNow"));
});

test("a refund is answered without waiting for the notice email", async () => {
  await handleEvent(paid(), fakeStripe(), recorder().send);
  let deliver = () => {};
  const mail = new Promise<void>((done) => void (deliver = done));
  const answered = await Promise.race([
    handleEvent(refunded(1199), fakeStripe(), () => mail).then(() => true),
    new Promise<boolean>((done) => setTimeout(done, 2000, false)),
  ]);
  deliver();
  assert.equal(answered, true);
  assert.equal(await revokedNotices(), 1);
});

test("the renewal state of a revoked licence still follows Stripe, and ended stays ended", async () => {
  await handleEvent(session(), fakeStripe(), recorder().send);
  await prisma.licence.updateMany({ data: { isRevoked: true } });
  const cancelling = fakeStripe({ subscription: async () => subFacts({ renewal: "cancelling" }) });
  const updated = event("customer.subscription.updated", { id: "sub_1" });
  await handleEvent(updated, cancelling, recorder().send);
  assert.equal((await licence()).renewal, "cancelling");
  await handleEvent(event("customer.subscription.deleted", { id: "sub_1" }), fakeStripe(), recorder().send);
  await handleEvent(updated, cancelling, recorder().send);
  assert.deepEqual([(await licence()).renewal, (await licence()).isRevoked], ["ended", true]);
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

test("a full refund made while its invoice was being recorded still revokes and cancels", async () => {
  const api = fakeStripe({ charge: async (id) => ({ id, paymentIntentId: "pi_1", amountPence: 1199, refundedPence: 1199 }) });
  await handleEvent(paid(), api, recorder().send);
  assert.equal(await revokedNotices(), 1);
  const p = await prisma.payment.findFirstOrThrow(), l = await licence();
  assert.deepEqual([p.status, p.refundedPence, l.isRevoked, l.renewal], ["refunded", 1199, true, "ended"]);
  assert.equal(api.calls.filter((c) => c === "cancelNow").length, 1);
});

test("a partial refund made while its invoice was being recorded is noted on the payment", async () => {
  const api = fakeStripe({ charge: async (id) => ({ id, paymentIntentId: "pi_1", amountPence: 1199, refundedPence: 500 }) });
  await handleEvent(paid(), api, recorder().send);
  const p = await prisma.payment.findFirstOrThrow();
  assert.deepEqual([p.status, p.refundedPence, (await licence()).isRevoked], ["partly_refunded", 500, false]);
  assert.ok(!api.calls.includes("cancelNow"));
});

test("a licence payment is new or a renewal, never a change", async () => {
  const api = fakeStripe({ invoice: async (i) => invoiceFacts(i.id, { kind: "change" }) });
  await handleEvent(paid(), api, recorder().send);
  assert.equal((await prisma.payment.findFirstOrThrow()).kind, "renewal");
});

test("a payment the bank took back stops the licence and its billing, and a question from the bank doesn't", async () => {
  const api = fakeStripe({ subscription: async () => subFacts(), invoice: twoYears }), { sent, send } = recorder();
  await handleEvent(paid(), api, send);
  await handleEvent(disputed("created"), api, send);
  assert.equal((await licence()).isRevoked, false);
  await handleEvent(disputed("funds_withdrawn", { charge: "ch_other", payment_intent: null }), api, send);
  assert.equal((await licence()).isRevoked, false);
  await handleEvent(disputed("funds_withdrawn"), api, send);
  const l = await licence();
  assert.deepEqual([l.isRevoked, l.renewal], [true, "ended"]);
  assert.ok(api.calls.includes("cancelNow"));
  assert.equal(await revokedNotices(), 1);
  assert.ok(sent.length);
});

/** The admin's email goes out after the event is answered, so it is waited for. */
const settled = () => new Promise((done) => setTimeout(done, 60));
const withContact = async (run: () => Promise<void>) => {
  process.env.CONTACT_EMAIL = "owner@example.com";
  try { await run(); } finally { delete process.env.CONTACT_EMAIL; }
};

test("the admin hears of each sale once, and not of renewals", () => withContact(async () => {
  const api = fakeStripe({ invoice: twoYears }), { sent, send } = recorder();
  for (const e of [session(), paid("in_1"), paid("in_1"), paid("in_2")]) await handleEvent(e, api, send);
  await settled();
  const mine = sent.filter(([to]) => to === "owner@example.com");
  assert.equal(mine.length, 1);
  assert.equal(mine[0][1].subject, "InziteAudio sold for £11.99");
  for (const part of ["a@example.com", "£11.99, of which £2.00 is VAT", "United Kingdom", "https://apps.inzite.com/admin/payments"]) assert.ok(mine[0][1].text.includes(part), part);
}));

test("a sale's email names the code, and a free one says so", () => withContact(async () => {
  const partner = await prisma.partner.create({ data: { name: "The Podcast", code: "PODTEST", discountPercent: 10, sharePercent: 20, pageToken: "podtest" } });
  const { sent, send } = recorder();
  await handleEvent(paid(), fakeStripe({
    subscription: async () => subFacts({ partner: { id: partner.id, sharePence: 200 } }),
    invoice: async (i) => invoiceFacts(i.id, { amountPence: 0, taxPence: 0 }),
  }), send);
  await settled();
  const mine = sent.find(([to]) => to === "owner@example.com")![1];
  assert.equal(mine.subject, "InziteAudio: a free licence was taken");
  assert.match(mine.text, /Code: PODTEST, The Podcast/);
  await prisma.payment.deleteMany();
  await prisma.partner.deleteMany({ where: { code: "PODTEST" } });
}));

test("a sale counts as ever when the admin can't be emailed", () => withContact(async () => {
  await handleEvent(paid(), fakeStripe(), async (to) => { if (to === "owner@example.com") throw new Error("The mail server is down"); });
  await settled();
  assert.deepEqual(await counts(), [1, 1]);
  assert.equal((await licence()).keyEmailError, "");
}));

test("the price a licence was bought at is kept, and what it renews at follows Stripe", async () => {
  const { send } = recorder();
  await handleEvent(event("invoice.paid", { id: "in_1" }), fakeStripe({ subscription: async () => subFacts({ pricePence: 2500 }), invoice: twoYears }), send);
  await handleEvent(event("invoice.paid", { id: "in_2" }), fakeStripe({ subscription: async () => subFacts({ pricePence: 3000 }), invoice: twoYears }), send);
  const { boughtPence, renewalPence, renewalDays } = await licence();
  assert.deepEqual([boughtPence, renewalPence, renewalDays], [2500, 3000, 365]);
});
