// What a plan subscription is, as the app is told it, and the one place it is written.
import { sign } from "node:crypto";
import { Prisma, type Plan, type PlanSubscription } from "@/generated/prisma/client";
import { signingKey } from "../licensing/pass";
import { UNDER_LOCK_LONGEST_MS, type PlanScheduleFacts, type PlanSubscriptionFacts } from "../payments/stripe";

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
 * (`recordPlan` never passes null: a tier missing from the plans table is an error.) Each pending field is null when that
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

/**
 * The fields Stripe decides. Only the parts of the waiting change that differ from now are kept.
 * Stripe begins a new period before its payment has failed, so while a payment is owed the period's
 * end is the end of what was paid: the start of the first unpaid period, kept from `stored` if it
 * goes on into more of them.
 */
function stateOf(facts: PlanFacts, pending: PlanScheduleFacts | null, stored: PlanSubscription | null = null) {
  const paidTo = stored?.status === "past_due" ? stored.currentPeriodEnd : facts.periodStart;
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
    currentPeriodEnd: facts.status === "past_due" ? paidTo : facts.periodEnd,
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

const MARGIN_MS = 2_000;

/**
 * For Stripe calls made while a transaction holds locks (each with `UNDER_LOCK`): started before
 * the transaction, so it runs ahead of Prisma's clock. The answer is called before each call with
 * the number of requests it makes, and throws, calling nothing, when their longest time and a
 * margin no longer fit in the transaction's `timeout`, because the locks end with it.
 */
export function deadline(timeout: number) {
  const started = Date.now();
  return (calls = 1) => {
    const elapsed = Date.now() - started;
    if (elapsed + calls * UNDER_LOCK_LONGEST_MS + MARGIN_MS > timeout) {
      throw new Error(`Out of time under the locks (${elapsed} ms of ${timeout} ms): nothing more is asked of Stripe`);
    }
  };
}

/** One event at a time for a subscription: taken before Stripe is asked about it. */
export const lockSubscription = (tx: Prisma.TransactionClient, id: string) => lock(tx, `plan-subscription:${id}`);

/** One change asked for by the app at a time for a subscription. Apart from the webhook's locks, which it never waits for. */
export const lockPlanChange = (tx: Prisma.TransactionClient, id: string) => lock(tx, `plan-change:${id}`);

/** One event at a time for an organisation's subscriptions: always taken after the subscription's. */
export const lockOrganisation = (tx: Prisma.TransactionClient, app: string, account: string) => lock(tx, `plan:${app}:${account}`);

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

/** Throws when a tier isn't in the plans table, so that Stripe sends the event again and the log shows why. */
async function findTier(tx: Prisma.TransactionClient, sub: PlanSubscription, tier: string): Promise<Plan> {
  const plan = await tx.plan.findUnique({ where: { app_tier: { app: sub.app, tier } } });
  if (!plan) throw new Error(`Plan ${sub.app}/${tier} of Stripe subscription ${sub.stripeSubscriptionId} is not in the plans table: add it at /admin/apps`);
  return plan;
}

/** The text the app is told of the subscription, as it is stored. Throws when a tier isn't in the plans table. */
export async function stateBody(db: Prisma.TransactionClient, sub: PlanSubscription): Promise<string> {
  const plan = await findTier(db, sub, sub.tier);
  const pendingPlan = sub.pendingTier ? await findTier(db, sub, sub.pendingTier) : null;
  return JSON.stringify(planState(sub, plan, pendingPlan));
}

/** The signature of exactly this text (Ed25519, `LICENCE_PRIVATE_KEY`), in base64url: notices and reads alike. */
export const signState = (body: string, key = signingKey()): string => sign(null, Buffer.from(body), key).toString("base64url");

async function notify(tx: Prisma.TransactionClient, sub: PlanSubscription) {
  // The signature is made when it is sent, over exactly this text.
  const body = await stateBody(tx, sub);
  await tx.planNotice.create({ data: { app: sub.app, account: sub.account, version: sub.version, body, nextAttemptAt: new Date() } });
}

/** How a subscription is to be stored, when it is one of two live ones for an organisation. */
export interface Second {
  /** This one is the newer, cancelled and refunded: the row of the one that is kept. */
  duplicateOf?: string;
  /** This one is the older: the row of the newer one, stored first, which is ended and marked as this one's second. */
  replacing?: string;
}

/**
 * Stores the subscription as Stripe has it now, and queues a notice to the app when what it is
 * told changes. Run in a transaction; holds a lock on the organisation until it ends, so that
 * events side by side are taken one at a time.
 *
 * - No change: nothing is written.
 * - Ended stays ended, whatever an older answer from Stripe says.
 * - Of two live subscriptions for one organisation the caller decides which is kept (`second`).
 *   The other is stored as ended with `duplicateOf` set, whatever Stripe says of it later, and the
 *   app never hears of it. Without `second`, a subscription that meets another live one is
 *   stored as its second.
 * - Versions rise across an organisation's subscriptions, so the app never takes a new
 *   subscription's first notice for an old one. Only its current subscription (the live one,
 *   or else the newest that isn't a second) tells the app anything.
 * - A subscription first seen already ended, for an organisation that has had one before, is
 *   stored without a notice: the app was told the last one ended.
 *
 * Answers the stored row's ID.
 */
export async function recordPlan(facts: PlanFacts, pending: PlanScheduleFacts | null, email: string, tx: Prisma.TransactionClient, second: Second = {}): Promise<string> {
  const { app, account } = facts;
  await lockOrganisation(tx, app, account);

  const stored = await tx.planSubscription.findUnique({ where: { stripeSubscriptionId: facts.id } });
  const details = {
    ...(email && email !== stored?.email ? { email } : {}),
    ...(facts.customerId !== stored?.stripeCustomerId ? { stripeCustomerId: facts.customerId } : {}),
  };
  if (second.replacing) {
    await tx.planSubscription.update({ where: { id: second.replacing }, data: { status: "ended", pendingTier: null, pendingInterval: null, pendingExtraSeats: null, pendingFrom: null } });
  }
  const live = await tx.planSubscription.findFirst({ where: { app, account, status: { not: "ended" }, NOT: { stripeSubscriptionId: facts.id } }, select: { id: true } });

  const duplicateOf = second.duplicateOf ?? stored?.duplicateOf ?? (!stored && live ? live.id : null);
  if (duplicateOf) {
    // Kept as Stripe has it, but ended from the start: it is cancelled.
    const data = { ...details, ...stateOf({ ...facts, status: "ended" }, null), duplicateOf };
    if (stored) return (await tx.planSubscription.update({ where: { id: stored.id }, data })).id;
    const sub = await tx.planSubscription.create({ data: { app, account, email, stripeCustomerId: facts.customerId, stripeSubscriptionId: facts.id, ...data, version: 0 } });
    return sub.id;
  }

  // An older answer from Stripe never brings an ended subscription, or a change waiting in it, back.
  const state = stateOf(stored?.status === "ended" ? { ...facts, status: "ended" } : facts, pending, stored);

  if (!stored) {
    const { _max } = await tx.planSubscription.aggregate({ where: { app, account }, _max: { version: true } });
    const sub = await tx.planSubscription.create({
      data: { app, account, email, stripeCustomerId: facts.customerId, stripeSubscriptionId: facts.id, ...state, version: (_max.version ?? 0) + 1 },
    });
    if (second.replacing) await tx.planSubscription.update({ where: { id: second.replacing }, data: { duplicateOf: sub.id } });
    if (state.status !== "ended" || _max.version === null) await notify(tx, sub);
    return sub.id;
  }

  const changed = (Object.keys(state) as (keyof typeof state)[]).some((field) => !same(stored[field], state[field]));
  if (!changed) {
    if (Object.keys(details).length) await tx.planSubscription.update({ where: { id: stored.id }, data: details });
    return stored.id;
  }

  const newest = await tx.planSubscription.findFirst({ where: { app, account, duplicateOf: null }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const isCurrent = stored.status !== "ended" || (!live && newest?.id === stored.id);
  if (!isCurrent) {
    await tx.planSubscription.update({ where: { id: stored.id }, data: { ...details, ...state } });
    return stored.id;
  }
  const sub = await tx.planSubscription.update({ where: { id: stored.id }, data: { ...details, ...state, version: { increment: 1 } } });
  await notify(tx, sub);
  return sub.id;
}
