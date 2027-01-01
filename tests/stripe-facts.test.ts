import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import Stripe from "stripe";

import { cancelSubscription, chargeFacts, dashboardUrl, invoiceFacts, stripeApi, subscriptionFacts } from "../src/lib/payments/stripe";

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
    email: "a@example.com",
    renewal: "active",
    periodEnd: new Date(periodEnd * 1000),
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
