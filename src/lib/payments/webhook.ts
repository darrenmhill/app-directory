// What Stripe's events do to licences and payments. Events come more than once, out of
// order and side by side, so each write is one that is safe to repeat: expiry and refunds
// only move forward, an ended subscription stays ended, and no event restores a revoked licence.
import type Stripe from "stripe";
import { findApp, findLicenceApp } from "../apps";
import { issue } from "../licensing";
import { storeLink } from "../licensing/key-link";
import { revoke } from "../licensing/notices";
import { handlePlanEvent } from "../plans/webhook";
import { prisma } from "../prisma";
import { RENEWAL_MARGIN_DAYS } from "./interval";
import { deliverKey, type SendKey } from "./key-email";
import { tellAdmin } from "./sale-email";
import { chargeFacts, type ChargeFacts, type Renewal, type StripeApi, type SubscriptionFacts } from "./stripe";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

async function setRenewal(subscriptionId: string, renewal: Renewal, sub?: SubscriptionFacts) {
  await prisma.licence.updateMany({
    where: { stripeSubscriptionId: subscriptionId, OR: [{ renewal: null }, { renewal: { not: "ended" } }] },
    data: { renewal, ...(sub && sub.pricePence !== null && sub.periodDays !== null ? { renewalPence: sub.pricePence, renewalDays: sub.periodDays } : {}) },
  });
}

/** For events about a licence that exists. Asks Stripe, as the event may be an old one. */
async function refreshRenewal(subscriptionId: string | null, api: StripeApi) {
  if (!subscriptionId || !(await prisma.licence.count({ where: { stripeSubscriptionId: subscriptionId } }))) return;
  const sub = await api.subscription(subscriptionId);
  await setRenewal(subscriptionId, sub.renewal, sub);
}

/**
 * The subscription's licence, made and sent its key by whichever event comes first,
 * and good until a little after the end of the period that was paid for.
 */
async function ensureLicence(sub: SubscriptionFacts & { app: string }, email: string, paidTo: Date, send: SendKey): Promise<string> {
  const { id, key } = await issue({ app: sub.app, email, reference: sub.id, note: "Stripe" });
  const until = new Date(paidTo.getTime() + RENEWAL_MARGIN_DAYS * 24 * 3600 * 1000);
  try {
    // The first time, the paid period replaces the length a new licence starts with.
    await prisma.licence.updateMany({
      where: { id, stripeSubscriptionId: null },
      data: { stripeSubscriptionId: sub.id, stripeCustomerId: sub.customerId, expiresAt: until, renewsAt: paidTo, boughtPence: sub.pricePence },
    });
    await prisma.licence.updateMany({ where: { id, expiresAt: { lt: until } }, data: { expiresAt: until } });
    await prisma.licence.updateMany({ where: { id, OR: [{ renewsAt: null }, { renewsAt: { lt: paidTo } }] }, data: { renewsAt: paidTo } });
    await setRenewal(sub.id, sub.renewal, sub);
  } finally {
    // The key is only known now, so it is sent even if the lines above failed.
    if (key) {
      // First, as the buyer is looking at the thank-you page and a mail server can be slow.
      if (sub.claim) {
        await storeLink(id, "deliver", sub.claim, key).catch((err) => console.error(`[Licence] ${id} can't be shown on the thank-you page:`, err instanceof Error ? err.message : err));
      }
      await deliverKey(id, key, send);
    }
  }
  return id;
}

/** The subscription, if it is for an app sold here as a licence. The Stripe account may sell other things. */
async function ourSubscription(id: string, api: StripeApi) {
  const sub = await api.subscription(id);
  const app = findLicenceApp(sub.app);
  return app ? { ...sub, app: app.slug } : null;
}

/** An offer that ends after its first period: stopped before the buyer is told when it renews. */
async function applyOffer(sub: SubscriptionFacts & { app: string }, api: StripeApi) {
  const offer = sub.offer ? await prisma.offer.findUnique({ where: { id: sub.offer } }) : null;
  if (offer && sub.place) await prisma.offerPlace.updateMany({ where: { id: sub.place, offerId: offer.id }, data: { isPaid: true } });
  if (!offer || offer.renews || sub.renewal !== "active") return { sub, offerId: offer?.id };
  await api.stopRenewal(sub.id);
  return { sub: { ...sub, renewal: "cancelling" as const }, offerId: offer.id };
}

async function checkoutCompleted(session: Stripe.Checkout.Session, api: StripeApi, send: SendKey) {
  const subscriptionId = idOf(session.subscription);
  if (session.mode !== "subscription" || session.payment_status === "unpaid" || !subscriptionId) return;
  const ours = await ourSubscription(subscriptionId, api);
  // Past due means a later period has begun unpaid. The first invoice says what was paid for.
  if (!ours || ours.renewal === "past_due") return;
  const { sub } = await applyOffer(ours, api);
  await ensureLicence(sub, sub.email || session.customer_details?.email || "", sub.periodEnd, send);
}

async function invoicePaid(object: Stripe.Invoice, api: StripeApi, send: SendKey) {
  const invoice = await api.invoice(object);
  if (!invoice.subscriptionId) return;
  const ours = await ourSubscription(invoice.subscriptionId, api);
  if (!ours) return;
  // An offer is for the first payment too.
  const { sub, offerId } = invoice.kind === "new" ? await applyOffer(ours, api) : { sub: ours };
  const email = sub.email || invoice.email;
  const licenceId = await ensureLicence(sub, email, invoice.periodEnd, send);
  // Partners earn on the first payment only.
  const partner = invoice.kind === "new" && sub.partner && (await prisma.partner.count({ where: { id: sub.partner.id } })) ? sub.partner : null;
  // One row for each invoice: a repeat of the event is skipped.
  const { count: isNewRow } = await prisma.payment.createMany({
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
      // A licence is never changed in place, so it has no pro rata payments.
      kind: invoice.kind === "change" ? "renewal" : invoice.kind,
      partnerId: partner?.id,
      partnerSharePence: partner?.sharePence,
      offerId,
    },
    skipDuplicates: true,
  });
  // Only the admin hears of it, so nothing waits for it.
  if (isNewRow && invoice.kind === "new") void tellAdmin(findLicenceApp(sub.app)!, invoice.id, send);
  // A refund that came before this row was dropped, so it is applied now.
  if (invoice.refundedPence > 0) {
    const charge = { id: invoice.chargeId, paymentIntentId: invoice.paymentIntentId, refundedPence: invoice.refundedPence };
    await chargeRefunded(charge, api, send);
  }
  // One made while the row was being written found nothing either: the charge is read again now that it is there.
  if (invoice.chargeId) {
    const charge = await api.charge(invoice.chargeId);
    if (charge.refundedPence > invoice.refundedPence) await chargeRefunded(charge, api, send);
  }
}

type Refund = Pick<ChargeFacts, "paymentIntentId" | "refundedPence"> & { id: string | null };

/** The bank took the money back for the buyer. The admin can restore the licence if that is settled. */
async function chargeDisputed(charge: Pick<ChargeFacts, "paymentIntentId"> & { id: string | null }, api: StripeApi, send: SendKey) {
  const payment = await paymentOf(charge);
  if (payment?.licence) await endLicence(payment.licence, api, send);
}

const paymentOf = async (charge: Pick<ChargeFacts, "paymentIntentId"> & { id: string | null }) =>
  (charge.id ? await prisma.payment.findFirst({ where: { stripeChargeId: charge.id }, include: { licence: true } }) : null) ??
  (charge.paymentIntentId ? await prisma.payment.findFirst({ where: { stripePaymentIntentId: charge.paymentIntentId }, include: { licence: true } }) : null);

async function chargeRefunded(charge: Refund, api: StripeApi, send: SendKey) {
  const payment = await paymentOf(charge);
  if (!payment) return;

  const full = charge.refundedPence >= payment.amountPence;
  if (charge.refundedPence > 0) {
    await prisma.payment.updateMany({
      where: { id: payment.id, refundedPence: { lt: charge.refundedPence } },
      data: { refundedPence: charge.refundedPence, status: full ? "refunded" : "partly_refunded" },
    });
  }
  if (full && payment.licence) await endLicence(payment.licence, api, send);
}

/** Stops the key and the billing. Done again on a repeat, in case it failed part way. */
async function endLicence({ id, stripeSubscriptionId }: { id: string; stripeSubscriptionId: string | null }, api: StripeApi, send: SendKey) {
  // Not waited for: a slow mail server would make Stripe give up on this answer and send again.
  await revoke(id, send, { renewal: "ended" }, false);
  // Fails if Stripe can't cancel, so that the event comes again: it would go on billing.
  if (stripeSubscriptionId) await api.cancelNow(stripeSubscriptionId);
}

/** Found as the licence code finds it: by the charge, then by its payment intent. */
async function recordedPayment(charge: Pick<ChargeFacts, "id" | "paymentIntentId">) {
  const select = { app: true, planSubscriptionId: true };
  return (
    (charge.id ? await prisma.payment.findFirst({ where: { stripeChargeId: charge.id }, select }) : null) ??
    (charge.paymentIntentId ? await prisma.payment.findFirst({ where: { stripePaymentIntentId: charge.paymentIntentId }, select }) : null)
  );
}

type Marks = { app: string | null; kind: string | null };
const marksOf = (metadata: Stripe.Metadata | null | undefined): Marks => ({ app: metadata?.app ?? null, kind: metadata?.kind ?? null });

/**
 * The app and kind (licence or plan) the event is for, from the metadata this site put on the
 * session and the subscription. Sessions made before kinds existed have none: they are licences.
 * Null when the event is about nothing here.
 */
async function marks(event: Stripe.Event, api: StripeApi): Promise<Marks | null> {
  switch (event.type) {
    case "checkout.session.completed":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return marksOf(event.data.object.metadata);
    case "invoice.paid":
    case "invoice.payment_failed": {
      // The invoice keeps a copy of its subscription's metadata; without one, the subscription is asked.
      const details = event.data.object.parent?.subscription_details;
      if (details?.metadata?.app) return marksOf(details.metadata);
      const subscriptionId = idOf(details?.subscription);
      return subscriptionId ? { app: (await api.subscription(subscriptionId)).app, kind: null } : { app: null, kind: null };
    }
    case "charge.refunded": {
      // A refund is of a payment this site has recorded. With none yet there is nothing to do for
      // either kind: invoice.paid applies the refund when it records the payment.
      const payment = await recordedPayment(chargeFacts(event.data.object));
      if (!payment) return null;
      return { app: payment.app, kind: payment.planSubscriptionId ? "plan" : "licence" };
    }
    case "charge.dispute.funds_withdrawn": {
      const { charge, payment_intent } = event.data.object;
      const payment = await recordedPayment({ id: idOf(charge) ?? "", paymentIntentId: idOf(payment_intent) });
      return payment && { app: payment.app, kind: payment.planSubscriptionId ? "plan" : "licence" };
    }
    default:
      return { app: null, kind: null };
  }
}

/** Throws when the work couldn't be done, so that Stripe sends the event again. */
export async function handleEvent(event: Stripe.Event, api: StripeApi, send: SendKey): Promise<void> {
  const marked = await marks(event, api);
  if (!marked) return;
  const { app, kind } = marked;
  const planApp = findApp(app)?.kind === "plan";
  // The plan handlers check for themselves, with Stripe, that the subscription is a plan's.
  if (kind === "plan" || (kind === null && planApp)) return handlePlanEvent(event, api);
  if (planApp) {
    console.warn(`Stripe ${event.type} for plan app ${app} is marked ${kind}, not plan: ignored`);
    return;
  }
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
      return chargeRefunded(chargeFacts(event.data.object), api, send);
    // Not "created", which can be only a question from the bank.
    case "charge.dispute.funds_withdrawn":
      return chargeDisputed({ id: idOf(event.data.object.charge), paymentIntentId: idOf(event.data.object.payment_intent) }, api, send);
  }
}
