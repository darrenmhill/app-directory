// What a plan subscription is, as the app is told it, and the one place it is written.
import { Prisma, type Plan, type PlanSubscription } from "@/generated/prisma/client";
import type { PlanScheduleFacts, PlanSubscriptionFacts } from "../payments/stripe";

/** What the app is told: times in seconds, seats with the included users. */
export interface PlanState {
  app: string;
  account: string;
  tier: string;
  interval: string;
  seats: number;
  status: string;
  currentPeriodEnd: number;
  pendingTier: string | null;
  pendingInterval: string | null;
  pendingSeats: number | null;
  pendingFrom: number | null;
  version: number;
  issued: number;
}

type StateFields = Pick<
  PlanSubscription,
  "app" | "account" | "tier" | "interval" | "extraSeats" | "status" | "currentPeriodEnd" | "pendingTier" | "pendingInterval" | "pendingExtraSeats" | "pendingFrom" | "version"
>;

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * `plan` is the subscription's tier, `pendingPlan` the tier it moves to (null when it stays).
 * Without its plan row a tier counts no included users. Each pending field is null when that
 * part doesn't change.
 */
export function planState(sub: StateFields, plan: Plan | null, pendingPlan: Plan | null): PlanState {
  const seats = (plan?.includedUsers ?? 0) + sub.extraSeats;
  const after = sub.pendingFrom ? ((sub.pendingTier ? pendingPlan : plan)?.includedUsers ?? 0) + (sub.pendingExtraSeats ?? sub.extraSeats) : null;
  return {
    app: sub.app,
    account: sub.account,
    tier: sub.tier,
    interval: sub.interval,
    seats,
    status: sub.status,
    currentPeriodEnd: seconds(sub.currentPeriodEnd),
    pendingTier: sub.pendingTier,
    pendingInterval: sub.pendingInterval,
    pendingSeats: after === null || after === seats ? null : after,
    pendingFrom: sub.pendingFrom ? seconds(sub.pendingFrom) : null,
    version: sub.version,
    issued: Math.floor(Date.now() / 1000),
  };
}

/** A plan subscription as Stripe has it, checked to be one: an organisation, a tier and an interval. */
export type PlanFacts = PlanSubscriptionFacts & { app: string; account: string; tier: string; interval: "month" | "year" };

/** The fields Stripe decides. Only the parts of the waiting change that differ from now are kept. */
function stateOf(facts: PlanFacts, pending: PlanScheduleFacts | null) {
  const differs = <T>(next: T | null | undefined, now: T) => (next !== null && next !== undefined && next !== now ? next : null);
  const waiting = pending && facts.status !== "ended" ? pending : null;
  const pendingTier = differs(waiting?.tier, facts.tier);
  const pendingInterval = differs(waiting?.interval, facts.interval);
  const pendingExtraSeats = differs(waiting?.extraSeats, facts.extraSeats);
  const anything = pendingTier !== null || pendingInterval !== null || pendingExtraSeats !== null;
  return {
    tier: facts.tier,
    interval: facts.interval,
    extraSeats: facts.extraSeats,
    status: facts.status,
    currentPeriodEnd: facts.periodEnd,
    pendingTier,
    pendingInterval,
    pendingExtraSeats,
    pendingFrom: anything ? waiting!.from : null,
  };
}

/** Held until the transaction ends. Taken again in the same transaction, it is already held. */
async function lock(tx: Prisma.TransactionClient, key: string) {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/** One event at a time for a subscription: taken before Stripe is asked about it. */
export const lockSubscription = (tx: Prisma.TransactionClient, id: string) => lock(tx, `plan-subscription:${id}`);

/** One event at a time for an organisation's subscriptions: always taken after the subscription's. */
export const lockOrganisation = (tx: Prisma.TransactionClient, app: string, account: string) => lock(tx, `plan:${app}:${account}`);

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

async function notify(tx: Prisma.TransactionClient, sub: PlanSubscription) {
  const [plan, pendingPlan] = await Promise.all([
    tx.plan.findUnique({ where: { app_tier: { app: sub.app, tier: sub.tier } } }),
    sub.pendingTier ? tx.plan.findUnique({ where: { app_tier: { app: sub.app, tier: sub.pendingTier } } }) : null,
  ]);
  if (!plan) console.warn(`Plan ${sub.app}/${sub.tier} of ${sub.stripeSubscriptionId} is not in the plans table: it counts no included users`);
  // The signature is made when it is sent, over exactly this text.
  const body = JSON.stringify(planState(sub, plan, pendingPlan));
  await tx.planNotice.create({ data: { app: sub.app, account: sub.account, version: sub.version, body, nextAttemptAt: new Date() } });
}

/**
 * Stores the subscription as Stripe has it now, and queues a notice to the app when what it is
 * told changes. Run in a transaction; holds a lock on the organisation until it ends, so that
 * events side by side are taken one at a time.
 *
 * - No change: nothing is written.
 * - Ended stays ended, whatever an older answer from Stripe says.
 * - A second live subscription for the organisation is not stored: answers null, and the caller
 *   cancels it. The caller decides first which of the two is older (Stripe's `created`): when the
 *   one being stored is, it passes `replacing`, the row of the newer one, which it takes over.
 *   (Once the organisation has no live subscription, a late event for one that was cancelled as
 *   a second one is stored like any other, as ended: the organisation has ended already.)
 * - Versions rise across an organisation's subscriptions, so the app never takes a new
 *   subscription's first notice for an old one. Only its current subscription (the live one,
 *   or else the newest) tells the app anything.
 *
 * Answers the stored row's ID, or null for a second subscription.
 */
export async function recordPlan(
  facts: PlanFacts,
  pending: PlanScheduleFacts | null,
  email: string,
  tx: Prisma.TransactionClient,
  replacing?: string,
): Promise<string | null> {
  const { app, account } = facts;
  await lockOrganisation(tx, app, account);

  if (replacing) {
    const sub = await tx.planSubscription.update({
      where: { id: replacing },
      data: {
        stripeSubscriptionId: facts.id,
        stripeCustomerId: facts.customerId,
        ...(email ? { email } : {}),
        ...stateOf(facts, pending),
        version: { increment: 1 },
      },
    });
    await notify(tx, sub);
    return sub.id;
  }

  const stored = await tx.planSubscription.findUnique({ where: { stripeSubscriptionId: facts.id } });
  const live = await tx.planSubscription.findFirst({ where: { app, account, status: { not: "ended" } }, select: { id: true } });
  // An older answer from Stripe never brings an ended subscription, or a change waiting in it, back.
  const state = stateOf(stored?.status === "ended" ? { ...facts, status: "ended" } : facts, pending);

  if (!stored) {
    if (live) return null;
    const { _max } = await tx.planSubscription.aggregate({ where: { app, account }, _max: { version: true } });
    const sub = await tx.planSubscription.create({
      data: { app, account, email, stripeCustomerId: facts.customerId, stripeSubscriptionId: facts.id, ...state, version: (_max.version ?? 0) + 1 },
    });
    await notify(tx, sub);
    return sub.id;
  }

  const changed = (Object.keys(state) as (keyof typeof state)[]).some((field) => !same(stored[field], state[field]));
  const details = { ...(email && email !== stored.email ? { email } : {}), ...(facts.customerId !== stored.stripeCustomerId ? { stripeCustomerId: facts.customerId } : {}) };
  if (!changed) {
    if (Object.keys(details).length) await tx.planSubscription.update({ where: { id: stored.id }, data: details });
    return stored.id;
  }

  const newest = await tx.planSubscription.findFirst({ where: { app, account }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const isCurrent = live ? live.id === stored.id : newest?.id === stored.id;
  if (!isCurrent) {
    await tx.planSubscription.update({ where: { id: stored.id }, data: { ...details, ...state } });
    return stored.id;
  }
  const sub = await tx.planSubscription.update({ where: { id: stored.id }, data: { ...details, ...state, version: { increment: 1 } } });
  await notify(tx, sub);
  return sub.id;
}
