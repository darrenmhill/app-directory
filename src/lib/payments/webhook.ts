// What Stripe's events do to licences and payments. Events come more than once, out of
// order and side by side, so each write is one that is safe to repeat: expiry and refunds
// only move forward, and an ended or revoked licence doesn't come back.
import type Stripe from "stripe";
import { findApp } from "../apps";
import { issue } from "../licensing";
import { prisma } from "../prisma";
import { deliverKey, type SendKey } from "./key-email";
import { chargeFacts, type ChargeFacts, type Renewal, type StripeApi, type SubscriptionFacts } from "./stripe";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

async function setRenewal(subscriptionId: string, renewal: Renewal) {
  await prisma.licence.updateMany({
    where: { stripeSubscriptionId: subscriptionId, isRevoked: false, OR: [{ renewal: null }, { renewal: { not: "ended" } }] },
    data: { renewal },
  });
}

/** For events about a licence that exists. Asks Stripe, as the event may be an old one. */
async function refreshRenewal(subscriptionId: string | null, api: StripeApi) {
  if (!subscriptionId || !(await prisma.licence.count({ where: { stripeSubscriptionId: subscriptionId } }))) return;
  await setRenewal(subscriptionId, (await api.subscription(subscriptionId)).renewal);
}

/**
 * The subscription's licence, made and sent its key by whichever event comes first,
 * and good until at least the end of the period that was paid for.
 */
async function ensureLicence(sub: SubscriptionFacts & { app: string }, email: string, paidTo: Date, send: SendKey): Promise<string> {
  const { id, key } = await issue({ app: sub.app, email, reference: sub.id, note: "Stripe" });
  try {
    // The first time, the paid period replaces the length a new licence starts with.
    await prisma.licence.updateMany({
      where: { id, stripeSubscriptionId: null },
      data: { stripeSubscriptionId: sub.id, stripeCustomerId: sub.customerId, expiresAt: paidTo, renewsAt: paidTo },
    });
    await prisma.licence.updateMany({ where: { id, expiresAt: { lt: paidTo } }, data: { expiresAt: paidTo } });
    await prisma.licence.updateMany({ where: { id, OR: [{ renewsAt: null }, { renewsAt: { lt: paidTo } }] }, data: { renewsAt: paidTo } });
    await setRenewal(sub.id, sub.renewal);
  } finally {
    // The key is only known now, so it is sent even if the lines above failed.
    if (key) await deliverKey(id, key, send);
  }
  return id;
}

/** The subscription, if it is for an app sold here. The Stripe account may sell other things. */
async function ourSubscription(id: string, api: StripeApi) {
  const sub = await api.subscription(id);
  const app = findApp(sub.app);
  return app ? { ...sub, app: app.slug } : null;
}

async function checkoutCompleted(session: Stripe.Checkout.Session, api: StripeApi, send: SendKey) {
  const subscriptionId = idOf(session.subscription);
  if (session.mode !== "subscription" || session.payment_status !== "paid" || !subscriptionId) return;
  const sub = await ourSubscription(subscriptionId, api);
  // Past due means a later period has begun unpaid. The first invoice says what was paid for.
  if (!sub || sub.renewal === "past_due") return;
  await ensureLicence(sub, sub.email || session.customer_details?.email || "", sub.periodEnd, send);
}

async function invoicePaid(object: Stripe.Invoice, api: StripeApi, send: SendKey) {
  const invoice = await api.invoice(object);
  if (!invoice.subscriptionId) return;
  const sub = await ourSubscription(invoice.subscriptionId, api);
  if (!sub) return;
  const email = sub.email || invoice.email;
  const licenceId = await ensureLicence(sub, email, invoice.periodEnd, send);
  // One row for each invoice: a repeat of the event is skipped.
  await prisma.payment.createMany({
    data: {
      app: sub.app,
      licenceId,
      stripeInvoiceId: invoice.id,
      stripePaymentIntentId: invoice.paymentIntentId,
      stripeChargeId: invoice.chargeId,
      email,
      amountPence: invoice.amountPence,
      taxPence: invoice.taxPence,
      country: invoice.country,
      currency: invoice.currency,
      kind: invoice.kind,
    },
    skipDuplicates: true,
  });
}

async function chargeRefunded(charge: ChargeFacts, api: StripeApi) {
  const include = { licence: true };
  const payment =
    (await prisma.payment.findFirst({ where: { stripeChargeId: charge.id }, include })) ??
    (charge.paymentIntentId ? await prisma.payment.findFirst({ where: { stripePaymentIntentId: charge.paymentIntentId }, include }) : null);
  if (!payment) return;

  const full = charge.refundedPence >= payment.amountPence;
  if (charge.refundedPence > 0) {
    await prisma.payment.updateMany({
      where: { id: payment.id, refundedPence: { lt: charge.refundedPence } },
      data: { refundedPence: charge.refundedPence, status: full ? "refunded" : "partly_refunded" },
    });
  }
  if (!full || !payment.licence) return;

  // Done again on a repeat, in case it failed part way.
  const { id, stripeSubscriptionId } = payment.licence;
  await prisma.licence.update({ where: { id }, data: { isRevoked: true, renewal: "ended" } });
  if (stripeSubscriptionId) {
    await api.cancelNow(stripeSubscriptionId).catch((err) => {
      console.error(`[Stripe] ${stripeSubscriptionId} not cancelled after a refund:`, err instanceof Error ? err.message : err);
    });
  }
}

/** Throws when the work couldn't be done, so that Stripe sends the event again. */
export async function handleEvent(event: Stripe.Event, api: StripeApi, send: SendKey): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed":
      return checkoutCompleted(event.data.object, api, send);
    case "invoice.paid":
      return invoicePaid(event.data.object, api, send);
    case "invoice.payment_failed":
      return refreshRenewal(idOf(event.data.object.parent?.subscription_details?.subscription), api);
    case "customer.subscription.updated":
      return refreshRenewal(event.data.object.id, api);
    case "customer.subscription.deleted":
      // Final, so there is nothing to ask.
      return setRenewal(event.data.object.id, "ended");
    case "charge.refunded":
      return chargeRefunded(chargeFacts(event.data.object), api);
  }
}
