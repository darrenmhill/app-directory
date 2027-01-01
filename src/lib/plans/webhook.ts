// What Stripe's events do to plan subscriptions and their payments. Each handler asks Stripe
// for the subscription as it is now, so events may come more than once and in any order.
import type Stripe from "stripe";
import type { Prisma } from "@/generated/prisma/client";
import { findApp } from "../apps";
import type { ChargeFacts, InvoiceFacts, PlanSubscriptionFacts, StripeApi } from "../payments/stripe";
import { chargeFacts, UNDER_LOCK, UNDER_LOCK_LONGEST_MS } from "../payments/stripe";
import { prisma } from "../prisma";
import { lockOrganisation, lockSubscription, recordPlan, type PlanFacts } from "./state";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

/** A subscription this site made for a plan app, with everything a plan needs. */
function checked(facts: PlanSubscriptionFacts): facts is PlanFacts {
  return facts.kind === "plan" && findApp(facts.app)?.kind === "plan" && !!facts.account && !!facts.tier && !!facts.interval;
}

/**
 * A transaction holds its locks while Stripe is asked. The locks are per subscription and per
 * organisation, and plan events are few, so waiting is rare; Prisma's default of 5 seconds would
 * fail a slow Stripe answer, so it is longer.
 *
 * Each call under the locks gives up after `UNDER_LOCK_LONGEST_MS` at worst, and a takeover
 * makes several in a row, so a limit per call is not enough. Before each call, `inTime` checks
 * that the longest it can take, and a margin, still fit in what is left of the transaction;
 * if not, it throws before calling, the transaction is rolled back, and Stripe sends the event
 * again. The clock starts before the transaction does (and before any wait for a lock), so it
 * runs ahead of Prisma's. The limit leaves room for a takeover: a `cancelNow` (which may have to
 * read the subscription after a refused cancel: two calls) can still start 12 s in.
 */
const WHILE_STRIPE_IS_ASKED = { timeout: 40_000 };
const MARGIN_MS = 2_000;

/** Throws, before a Stripe call that might not end before the transaction does, so that Stripe sends the event again. */
function deadline(timeout: number) {
  const started = Date.now();
  return (calls = 1) => {
    const elapsed = Date.now() - started;
    if (elapsed + calls * UNDER_LOCK_LONGEST_MS + MARGIN_MS > timeout) {
      throw new Error(`Out of time under the locks (${elapsed} ms of ${timeout} ms): Stripe will send the event again`);
    }
  };
}

/**
 * Stores the subscription as Stripe has it now, and the invoice's payment with it when there is
 * one. Stripe is asked only once the subscription is locked, so that an answer read before a
 * change can't be stored after it, and the payment is written under the same locks, so that a
 * second subscription's refund (below) never misses it.
 *
 * Of two live subscriptions for one organisation (two Checkouts opened before either was paid)
 * the older, by Stripe's `created`, is kept. The newer is cancelled, its payments refunded, and
 * it is stored as ended with `duplicateOf` (`duplicate: true`).
 *
 * Answers a null ID, storing nothing, for a subscription that isn't a plan's, for one whose
 * first payment hasn't gone through (`incomplete`), and for one first seen already ended by an
 * organisation that has never had one, unless the event is an invoice with money on it (never
 * paid for: it tells the app nothing and uses up no trial). One that was paid is stored as
 * ended with its payment, and the app is told it ended. Throws if Stripe or the database fails.
 */
async function syncPlan(
  subscriptionId: string,
  api: StripeApi,
  { email: fallbackEmail = "", ended = false, invoice }: { email?: string; ended?: boolean; invoice?: InvoiceFacts } = {},
): Promise<{ id: string | null; duplicate: boolean; facts: PlanSubscriptionFacts }> {
  const inTime = deadline(WHILE_STRIPE_IS_ASKED.timeout);
  const result = await prisma.$transaction(async (tx) => {
    await lockSubscription(tx, subscriptionId);
    inTime();
    const facts = await api.planSubscription(subscriptionId);
    if (!checked(facts)) {
      console.warn(`Stripe subscription ${subscriptionId} is not a plan this site sells (app ${facts.app}, kind ${facts.kind}, account ${facts.account}): ignored`);
      return { id: null, duplicate: false, facts };
    }
    // Final, whatever Stripe answers.
    if (ended) facts.status = "ended";
    if (facts.status === "incomplete") return { id: null, duplicate: false, facts };
    const pending = facts.scheduleId && facts.status !== "ended" ? (inTime(), await api.planSchedule(facts.scheduleId)) : null;
    const email = facts.email || fallbackEmail;
    const { app, account } = facts;

    await lockOrganisation(tx, app, account);
    const stored = await tx.planSubscription.findUnique({ where: { stripeSubscriptionId: subscriptionId }, select: { duplicateOf: true } });
    // Never paid for: no row, no notice, no trial used. An invoice with money on it was paid, so its subscription is stored, ended, with the payment.
    const paid = !!invoice && invoice.amountPence > 0;
    if (!stored && !paid && facts.status === "ended" && !(await tx.planSubscription.count({ where: { app, account } }))) return { id: null, duplicate: false, facts };

    let outcome: { id: string; duplicate: boolean };
    const live = stored ? null : await tx.planSubscription.findFirst({ where: { app, account, status: { not: "ended" } } });
    if (stored?.duplicateOf) {
      outcome = { id: await recordPlan(facts, pending, email, tx), duplicate: true };
    } else if (!live) {
      outcome = { id: await recordPlan(facts, pending, email, tx), duplicate: false };
    } else if ((inTime(), await api.planSubscription(live.stripeSubscriptionId)).created <= facts.created) {
      console.warn(`Stripe subscription ${subscriptionId} is a second one for ${app} organisation ${account}: cancelled, and its payments refunded`);
      outcome = { id: await recordPlan(facts, pending, email, tx, { duplicateOf: live.id }), duplicate: true };
    } else {
      // The stored one is the newer: it is cancelled and refunded first, so that a failure leaves it as it was.
      console.warn(`Stripe subscription ${live.stripeSubscriptionId} is a second one for ${app} organisation ${account}, newer than ${subscriptionId}: cancelled and its payments refunded`);
      inTime(2);
      await api.cancelNow(live.stripeSubscriptionId, UNDER_LOCK);
      const paid = await tx.payment.findMany({ where: { planSubscriptionId: live.id, stripePaymentIntentId: { not: null } } });
      for (const payment of paid) {
        if (payment.amountPence <= payment.refundedPence) continue;
        inTime();
        await api.refund(payment.stripePaymentIntentId!, UNDER_LOCK);
      }
      outcome = { id: await recordPlan(facts, pending, email, tx, { replacing: live.id }), duplicate: false };
    }
    if (invoice) await recordPayment(tx, outcome.id, invoice);
    return { ...outcome, facts };
  }, WHILE_STRIPE_IS_ASKED);

  // Done again on every event for it until Stripe says it has ended.
  if (result.duplicate && result.facts.status !== "ended") await api.cancelNow(subscriptionId);
  return result;
}

/**
 * One row for each invoice that was paid for something: a trial's is for nothing, and isn't
 * income. Written under the organisation's lock, so that the first paid one is told apart.
 */
async function recordPayment(tx: Prisma.TransactionClient, id: string, invoice: InvoiceFacts) {
  if (invoice.amountPence <= 0) return;
  const sub = await tx.planSubscription.findUniqueOrThrow({ where: { id }, select: { app: true, email: true } });
  // The first paid invoice is new, even after a trial (a cycle's) or an upgrade during it (an update's).
  const earlier = await tx.payment.count({ where: { planSubscriptionId: id, amountPence: { gt: 0 }, NOT: { stripeInvoiceId: invoice.id } } });
  await tx.payment.createMany({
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
      kind: earlier === 0 ? "new" : invoice.kind,
    },
    skipDuplicates: true,
  });
}

async function invoicePaid(object: Stripe.Invoice, api: StripeApi) {
  const invoice = await api.invoice(object);
  if (!invoice.subscriptionId) return;
  const { id, duplicate } = await syncPlan(invoice.subscriptionId, api, { email: invoice.email, invoice });
  if (!id) return;
  // A second subscription gets its money back, once.
  if (duplicate && invoice.paymentIntentId && invoice.amountPence > invoice.refundedPence) await api.refund(invoice.paymentIntentId);
  // A refund made before the row was there found nothing, so the charge is read again now that it is.
  const fresh = invoice.chargeId && invoice.amountPence > 0 ? (await api.charge(invoice.chargeId)).refundedPence : 0;
  const refundedPence = Math.max(invoice.refundedPence, fresh);
  if (refundedPence > 0) await chargeRefunded({ id: invoice.chargeId, paymentIntentId: invoice.paymentIntentId, refundedPence });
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
      await syncPlan(subscriptionId, api, { email: session.customer_details?.email ?? "" });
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
      await syncPlan(event.data.object.id, api, { ended: true });
      return;
    case "charge.refunded":
      return chargeRefunded(chargeFacts(event.data.object));
  }
}
