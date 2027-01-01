// What Stripe's events do to plan subscriptions and their payments. Each handler asks Stripe
// for the subscription as it is now, so events may come more than once and in any order.
import type Stripe from "stripe";
import { findApp } from "../apps";
import type { ChargeFacts, PlanSubscriptionFacts, StripeApi } from "../payments/stripe";
import { chargeFacts } from "../payments/stripe";
import { prisma } from "../prisma";
import { lockOrganisation, lockSubscription, recordPlan, type PlanFacts } from "./state";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

/** A subscription this site made for a plan app, with everything a plan needs. */
function checked(facts: PlanSubscriptionFacts): facts is PlanFacts {
  return facts.kind === "plan" && findApp(facts.app)?.kind === "plan" && !!facts.account && !!facts.tier && !!facts.interval;
}

/**
 * A transaction holds its locks while Stripe is asked, which takes a few seconds at worst. The
 * locks are per subscription and per organisation, and plan events are few, so waiting is rare;
 * Prisma's default of 5 seconds would fail a slow Stripe answer, so it is longer.
 */
const WHILE_STRIPE_IS_ASKED = { timeout: 20_000 };

/**
 * Stores the subscription as Stripe has it now. Stripe is asked only once the subscription is
 * locked, so that an answer read before a change can't be stored after it.
 *
 * Of two live subscriptions for one organisation (two Checkouts opened before either was paid)
 * the older, by Stripe's `created`, is kept. The newer is cancelled, its payments refunded, and
 * it is stored as ended with `duplicateOf` (`duplicate: true`).
 *
 * Answers a null ID for a subscription that isn't a plan's, and for one whose first payment
 * hasn't gone through (`incomplete`): it isn't stored until it has. Throws if Stripe or the
 * database fails.
 */
async function syncPlan(subscriptionId: string, api: StripeApi, fallbackEmail = "", ended = false): Promise<{ id: string | null; duplicate: boolean; facts: PlanSubscriptionFacts }> {
  const result = await prisma.$transaction(async (tx) => {
    await lockSubscription(tx, subscriptionId);
    const facts = await api.planSubscription(subscriptionId);
    if (!checked(facts)) {
      console.warn(`Stripe subscription ${subscriptionId} is not a plan this site sells (app ${facts.app}, kind ${facts.kind}, account ${facts.account}): ignored`);
      return { id: null, duplicate: false, facts };
    }
    // Final, whatever Stripe answers.
    if (ended) facts.status = "ended";
    if (facts.status === "incomplete") return { id: null, duplicate: false, facts };
    const pending = facts.scheduleId && facts.status !== "ended" ? await api.planSchedule(facts.scheduleId) : null;
    const email = facts.email || fallbackEmail;

    await lockOrganisation(tx, facts.app, facts.account);
    const stored = await tx.planSubscription.findUnique({ where: { stripeSubscriptionId: subscriptionId }, select: { duplicateOf: true } });
    if (stored?.duplicateOf) return { id: await recordPlan(facts, pending, email, tx), duplicate: true, facts };
    const live = stored ? null : await tx.planSubscription.findFirst({ where: { app: facts.app, account: facts.account, status: { not: "ended" } } });
    if (!live) return { id: await recordPlan(facts, pending, email, tx), duplicate: false, facts };

    if ((await api.planSubscription(live.stripeSubscriptionId)).created <= facts.created) {
      console.warn(`Stripe subscription ${subscriptionId} is a second one for ${facts.app} organisation ${facts.account}: cancelled, and its payments refunded`);
      return { id: await recordPlan(facts, pending, email, tx, { duplicateOf: live.id }), duplicate: true, facts };
    }
    // The stored one is the newer: it is cancelled and refunded first, so that a failure leaves it as it was.
    console.warn(`Stripe subscription ${live.stripeSubscriptionId} is a second one for ${facts.app} organisation ${facts.account}, newer than ${subscriptionId}: cancelled and its payments refunded`);
    await api.cancelNow(live.stripeSubscriptionId);
    const paid = await tx.payment.findMany({ where: { planSubscriptionId: live.id, stripePaymentIntentId: { not: null } } });
    for (const payment of paid) if (payment.amountPence > payment.refundedPence) await api.refund(payment.stripePaymentIntentId!);
    return { id: await recordPlan(facts, pending, email, tx, { replacing: live.id }), duplicate: false, facts };
  }, WHILE_STRIPE_IS_ASKED);

  // Done again on every event for it until Stripe says it has ended.
  if (result.duplicate && result.facts.status !== "ended") await api.cancelNow(subscriptionId);
  return result;
}

async function invoicePaid(object: Stripe.Invoice, api: StripeApi) {
  const invoice = await api.invoice(object);
  if (!invoice.subscriptionId) return;
  const { id, duplicate } = await syncPlan(invoice.subscriptionId, api, invoice.email);
  if (!id) return;
  // A trial's invoice is for nothing, and isn't income.
  if (invoice.amountPence > 0) {
    const sub = await prisma.planSubscription.findUniqueOrThrow({ where: { id }, select: { app: true, email: true } });
    // After a trial the first charge is a cycle's, but it is the first payment.
    const earlier = await prisma.payment.count({ where: { planSubscriptionId: id, amountPence: { gt: 0 }, NOT: { stripeInvoiceId: invoice.id } } });
    await prisma.payment.createMany({
      data: {
        app: sub.app,
        planSubscriptionId: id,
        stripeInvoiceId: invoice.id,
        stripePaymentIntentId: invoice.paymentIntentId,
        stripeChargeId: invoice.chargeId,
        email: sub.email || invoice.email,
        amountPence: invoice.amountPence,
        taxPence: invoice.taxPence,
        country: invoice.country,
        currency: invoice.currency,
        kind: invoice.kind === "renewal" && earlier === 0 ? "new" : invoice.kind,
      },
      skipDuplicates: true,
    });
  }
  // A second subscription gets its money back, once.
  if (duplicate && invoice.paymentIntentId && invoice.amountPence > invoice.refundedPence) await api.refund(invoice.paymentIntentId);
  // A refund that came before this row was dropped, so it is applied now.
  if (invoice.refundedPence > 0) await chargeRefunded({ id: invoice.chargeId, paymentIntentId: invoice.paymentIntentId, refundedPence: invoice.refundedPence });
}

/** Only notes the refund: the plan goes on until the admin or the customer cancels it. */
async function chargeRefunded(charge: Pick<ChargeFacts, "paymentIntentId" | "refundedPence"> & { id: string | null }) {
  const payment = await planPayment(charge);
  if (!payment || charge.refundedPence <= 0) return;
  await prisma.payment.updateMany({
    where: { id: payment.id, refundedPence: { lt: charge.refundedPence } },
    data: { refundedPence: charge.refundedPence, status: charge.refundedPence >= payment.amountPence ? "refunded" : "partly_refunded" },
  });
}

/** The payment of a plan that a charge is for, found by the charge or its payment intent. */
async function planPayment(charge: { id: string | null; paymentIntentId: string | null }) {
  const where = { planSubscriptionId: { not: null } };
  return (
    (charge.id ? await prisma.payment.findFirst({ where: { ...where, stripeChargeId: charge.id } }) : null) ??
    (charge.paymentIntentId ? await prisma.payment.findFirst({ where: { ...where, stripePaymentIntentId: charge.paymentIntentId } }) : null)
  );
}

/** For events already known to be about a plan. Throws when the work couldn't be done, so that Stripe sends the event again. */
export async function handlePlanEvent(event: Stripe.Event, api: StripeApi): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const subscriptionId = idOf(session.subscription);
      // A trial is paid for later: its Checkout needs no payment.
      if (session.mode !== "subscription" || !subscriptionId) return;
      if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return;
      await syncPlan(subscriptionId, api, session.customer_details?.email ?? "");
      return;
    }
    case "invoice.paid":
      return invoicePaid(event.data.object, api);
    case "invoice.payment_failed": {
      const subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
      if (subscriptionId) await syncPlan(subscriptionId, api);
      return;
    }
    case "customer.subscription.updated":
      await syncPlan(event.data.object.id, api);
      return;
    case "customer.subscription.deleted":
      await syncPlan(event.data.object.id, api, "", true);
      return;
    case "charge.refunded":
      return chargeRefunded(chargeFacts(event.data.object));
  }
}
