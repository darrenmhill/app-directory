// What Stripe's events do to plan subscriptions and their payments. Each handler asks Stripe
// for the subscription as it is now, so events may come more than once and in any order.
import type Stripe from "stripe";
import { findApp } from "../apps";
import type { ChargeFacts, PlanSubscriptionFacts, StripeApi } from "../payments/stripe";
import { chargeFacts } from "../payments/stripe";
import { prisma } from "../prisma";
import { recordPlan, type PlanFacts } from "./state";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

/** A subscription this site made for a plan app, with everything a plan needs. */
function checked(facts: PlanSubscriptionFacts): facts is PlanFacts {
  return facts.kind === "plan" && findApp(facts.app)?.kind === "plan" && !!facts.account && !!facts.tier && !!facts.interval;
}

/**
 * Stores the subscription as Stripe has it now. A second live one for the same organisation
 * (two Checkouts opened before either was paid) is cancelled and answers null, as does a
 * subscription that isn't a plan's. Throws if Stripe or the database fails.
 */
async function syncPlan(subscriptionId: string, api: StripeApi, fallbackEmail = "", ended = false): Promise<{ id: string | null; facts: PlanSubscriptionFacts }> {
  const facts = await api.planSubscription(subscriptionId);
  if (!checked(facts)) {
    console.warn(`Stripe subscription ${subscriptionId} is not a plan this site sells (app ${facts.app}, kind ${facts.kind}, account ${facts.account}): ignored`);
    return { id: null, facts };
  }
  // Final, whatever Stripe answers.
  if (ended) facts.status = "ended";
  const pending = facts.scheduleId && facts.status !== "ended" ? await api.planSchedule(facts.scheduleId) : null;
  const id = await prisma.$transaction((tx) => recordPlan(facts, pending, facts.email || fallbackEmail, tx));
  if (id === null) {
    console.warn(`Stripe subscription ${subscriptionId} is a second one for ${facts.app} organisation ${facts.account}: cancelled, and not stored; a payment for it is refunded`);
    if (facts.status !== "ended") await api.cancelNow(subscriptionId);
  }
  return { id, facts };
}

async function invoicePaid(object: Stripe.Invoice, api: StripeApi) {
  const invoice = await api.invoice(object);
  if (!invoice.subscriptionId) return;
  const { id, facts } = await syncPlan(invoice.subscriptionId, api, invoice.email);
  if (!id) {
    // A second subscription gets its money back, once.
    const duplicate = checked(facts);
    if (duplicate && invoice.paymentIntentId && invoice.amountPence > invoice.refundedPence) await api.refund(invoice.paymentIntentId);
    return;
  }
  // A trial's invoice is for nothing, and isn't income.
  if (invoice.amountPence <= 0) return;
  const sub = await prisma.planSubscription.findUniqueOrThrow({ where: { id }, select: { app: true, email: true } });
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
      kind: invoice.kind,
    },
    skipDuplicates: true,
  });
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
export async function planPayment(charge: { id: string | null; paymentIntentId: string | null }) {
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
