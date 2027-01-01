// What the app's server asks for once an organisation has a plan: another tier or interval, more
// or fewer seats, the Customer Portal. These only ask Stripe; the webhook stores what Stripe then
// says, and the app hears of it by notice. Stripe works out every pro rata amount.
import type { Plan } from "@/generated/prisma/client";
import Stripe from "stripe";
import { z } from "zod";
import type { AppInfo } from "../apps";
import type { PlanInterval, PlanItemPrices, PlanItems, PlanScheduleFacts, StripeApi } from "../payments/stripe";
import { prisma } from "../prisma";
import type { SlidingLimit } from "../sliding-limit";
import { ACCOUNT_PATTERN, planRequest, refuse } from "./api-auth";
import { isOwnAddress } from "./checkout";
import { currentSubscription, findPlan, hasSubscribed, isSelfService, liveSubscription, planSettings, priceFor } from "./plans";
import { ensurePlanProducts } from "./products";
import { deadline, lockPlanChange } from "./state";

/** A tier, an interval and a number of extra seats. */
export interface PlanChoice { plan: Plan; interval: PlanInterval; extraSeats: number }
export interface Classified { now: Partial<PlanChoice> | null; atPeriodEnd: Partial<PlanChoice> | null }

/**
 * Splits a move into what is done at once and what waits for the end of the paid period. Each part
 * is judged on its own: a higher tier (by `sortOrder`), monthly to yearly and more seats are
 * upgrades, charged pro rata now; a lower tier, yearly to monthly and fewer seats wait, with no
 * refund or credit. Another tier with the same `sortOrder` waits too.
 */
export function classify(current: PlanChoice, next: PlanChoice): Classified {
  const now: Partial<PlanChoice> = {}, atPeriodEnd: Partial<PlanChoice> = {};
  if (next.plan.tier !== current.plan.tier) (next.plan.sortOrder > current.plan.sortOrder ? now : atPeriodEnd).plan = next.plan;
  if (next.interval !== current.interval) (next.interval === "year" ? now : atPeriodEnd).interval = next.interval;
  if (next.extraSeats !== current.extraSeats) (next.extraSeats > current.extraSeats ? now : atPeriodEnd).extraSeats = next.extraSeats;
  const some = (part: Partial<PlanChoice>) => (Object.keys(part).length ? part : null);
  return { now: some(now), atPeriodEnd: some(atPeriodEnd) };
}

/** What is asked for: a tier and interval (plan-change), or a number of extra seats (plan-seats). The rest stays, or still waits. */
export type PlanMove = { tier: string; interval: PlanInterval } | { extraSeats: number };

/** Why a choice can't be sold, or null. A tier already held needn't be on sale still. */
function refusal(choice: PlanChoice, held: string, settings: { selfServeMaxUsers: number }): Response | null {
  const price = choice.plan.tier === held || choice.plan.isOnSale ? priceFor(choice.plan, choice.interval) : null;
  if (!price) return refuse(404, "no_such_plan");
  // A self-service plan's most users is within the app's limit, so it is the only limit on seats.
  const tooMany = choice.extraSeats > 0 && (price.extraPence === null || choice.plan.includedUsers + choice.extraSeats > choice.plan.maxUsers!);
  return !isSelfService(choice.plan, settings) || tooMany ? refuse(403, "contact_us") : null;
}

/** A choice Stripe already bills, with what its items are billed at. */
interface Billed { choice: PlanChoice; prices?: PlanItemPrices }

/**
 * The items for a choice. Of the same tier and interval as one already billed, each item keeps
 * what it is billed at (a price changed in the admin panel since applies to new subscriptions
 * only); an item it doesn't have yet, or another tier or interval, takes the plan's prices now.
 */
async function itemsFor(app: string, choice: PlanChoice, api: StripeApi, billed: Billed[]): Promise<PlanItems> {
  const { plan, interval, extraSeats } = choice;
  const same = billed.find((b) => b.choice.plan.tier === plan.tier && b.choice.interval === interval)?.prices;
  let products: Awaited<ReturnType<typeof ensurePlanProducts>> | undefined;
  const made = async () => (products ??= await ensurePlanProducts(app, plan, api));
  const { basePence, extraPence } = priceFor(plan, interval)!;

  const base = same?.base ?? { productId: (await made()).baseProductId, unitAmount: basePence };
  const items: PlanItems = { base: { ...base, interval } };
  if (extraSeats > 0) {
    const extra = same?.extra ?? { productId: (await made()).extraProductId!, unitAmount: extraPence! };
    items.extra = { ...extra, interval, quantity: extraSeats };
  }
  return items;
}

const isCardFailure = (err: unknown) => err instanceof Stripe.errors.StripeCardError;

/**
 * The lock ends with the transaction, so the transaction must outlast every Stripe call made
 * under it. Each call has `UNDER_LOCK`, and none is started unless its longest time still fits
 * (`deadline`). 150 s fits the usual longest path (read, schedule read, release, upgrade, read
 * again, schedule: 10 requests of at most 13 s); a path that makes products as well may run
 * out, and then stops before its next call.
 */
const WHILE_CHANGING = { maxWait: 10_000, timeout: 150_000 };

/** Requests each call makes, for the time check. Any other call is one. */
const REQUESTS: Partial<Record<keyof StripeApi, number>> = { updatePlanNow: 2, schedulePlanChange: 3, releasePlanSchedule: 2 };

/** The same Stripe, with the time checked before each call. */
function checkedInTime(api: StripeApi, inTime: (calls?: number) => void): StripeApi {
  const entries = Object.entries(api).map(([name, call]) => [
    name,
    typeof call === "function" ? (...args: unknown[]) => (inTime(REQUESTS[name as keyof StripeApi] ?? 1), call(...args)) : call,
  ]);
  return Object.fromEntries(entries) as StripeApi;
}

/**
 * Asks Stripe for the move. The subscription is read from Stripe, with the change waiting in its
 * schedule; what is asked replaces that part of the waiting change, and the rest of it still waits.
 *
 * A schedule holds the prices of the current phase, so when anything changes at once a schedule is
 * released first and made again afterwards for whatever still waits. If the card can't pay, the
 * change that was waiting is put back. Nothing waiting any more releases the schedule (the same
 * plan again cancels a waiting downgrade).
 *
 * Answers 202: what happened reaches the app by the webhook and a notice, never in this answer.
 */
export async function changePlan(app: AppInfo, account: string, move: PlanMove, unchecked: StripeApi): Promise<Response> {
  const live = await liveSubscription(app.slug, account);
  if (!live) return (await hasSubscribed(app.slug, account)) ? refuse(409, "ended") : refuse(404, "none");

  const api = checkedInTime(unchecked, deadline(WHILE_CHANGING.timeout));
  return prisma.$transaction(
    async (tx) => {
      await lockPlanChange(tx, live.stripeSubscriptionId);
      const facts = await api.planSubscription(live.stripeSubscriptionId);
      if (facts.status === "ended") return refuse(409, "ended");
      if (!facts.tier || !facts.interval) throw new Error(`Stripe subscription ${facts.id} has no tier or interval`);
      const pending: PlanScheduleFacts | null = facts.scheduleId ? await api.planSchedule(facts.scheduleId) : null;

      const currentPlan = await findPlan(app.slug, facts.tier);
      if (!currentPlan) throw new Error(`Plan ${app.slug}/${facts.tier} of Stripe subscription ${facts.id} is not in the plans table`);
      const current: PlanChoice = { plan: currentPlan, interval: facts.interval, extraSeats: facts.extraSeats };
      const plan = async (tier: string) => (tier === currentPlan.tier ? currentPlan : await findPlan(app.slug, tier));
      const waitingPlan = pending?.tier ? await plan(pending.tier) : currentPlan;
      if (!waitingPlan) throw new Error(`Plan ${app.slug}/${pending!.tier} waiting in Stripe subscription ${facts.id} is not in the plans table`);
      // What was waiting, as a whole: the current plan with the waiting parts.
      const waiting: PlanChoice | null = pending && {
        plan: waitingPlan,
        interval: pending.interval ?? current.interval,
        extraSeats: pending.extraSeats,
      };

      const nextTier = "tier" in move ? move.tier : (waiting ?? current).plan.tier;
      const nextPlan = await plan(nextTier);
      if (!nextPlan) return refuse(404, "no_such_plan");
      const next: PlanChoice = "tier" in move
        ? { plan: nextPlan, interval: move.interval, extraSeats: (waiting ?? current).extraSeats }
        : { plan: nextPlan, interval: (waiting ?? current).interval, extraSeats: move.extraSeats };

      const { now, atPeriodEnd } = classify(current, next);
      // Stripe would credit the unpaid time, and paying for the change alone would end the debt.
      if (now && facts.status === "past_due") return refuse(402, "payment_failed");
      // A schedule goes on into another period, which would undo the cancellation.
      if (atPeriodEnd && facts.status === "cancelling") return refuse(409, "cancelling");
      const afterNow: PlanChoice = { ...current, ...now };
      const settings = await planSettings(app.slug);
      for (const choice of now ? [afterNow, next] : [next]) {
        const refused = refusal(choice, current.plan.tier, settings);
        if (refused) return refused;
      }

      const metadata = (choice: PlanChoice) => ({ app: app.slug, kind: "plan", account, tier: choice.plan.tier });
      let released = false;
      if (facts.scheduleId && (now || !atPeriodEnd)) {
        await api.releasePlanSchedule(facts.scheduleId);
        released = true;
      }
      if (now) {
        try {
          await api.updatePlanNow(facts.id, await itemsFor(app.slug, afterNow, api, [{ choice: current, prices: facts.prices }]), metadata(afterNow));
        } catch (err) {
          if (released && waiting) {
            try {
              // Exactly what was waiting, at the prices it had.
              await api.schedulePlanChange(facts.id, await itemsFor(app.slug, waiting, api, [{ choice: waiting, prices: pending!.prices }]), metadata(waiting), pending!.from);
            } catch (again) {
              console.error(`[Plans] The change waiting for ${facts.id} was lost: an upgrade did not go through, and it could not be put back:`, again instanceof Error ? again.message : again);
            }
          }
          if (isCardFailure(err)) return refuse(402, "payment_failed");
          throw err;
        }
      }
      if (atPeriodEnd) {
        // After an upgrade the subscription is read again: monthly to yearly moves the period's end
        // to the end of the paid year, where what still waits must start.
        try {
          const billedNow = now ? await api.planSubscription(facts.id) : facts;
          const billed = [{ choice: afterNow, prices: billedNow.prices }, ...(waiting ? [{ choice: waiting, prices: pending!.prices }] : [])];
          await api.schedulePlanChange(facts.id, await itemsFor(app.slug, next, api, billed), metadata(next), billedNow.periodEnd);
        } catch (err) {
          if (now) {
            console.error(
              `[Plans] ${facts.id} was changed at once, but what waits for the period's end was not scheduled: the app must ask for that part again on its own:`,
              err instanceof Error ? err.message : err,
            );
          }
          throw err;
        }
      }
      return Response.json({ accepted: true }, { status: 202 });
    },
    WHILE_CHANGING,
  );
}

const account = z.string().regex(ACCOUNT_PATTERN);
const changeQuestion = z.object({ account, tier: z.string().min(1).max(64), interval: z.enum(["month", "year"]) });
const seatsQuestion = z.object({ account, extraSeats: z.int().min(0).max(10_000) });
const portalQuestion = z.object({ account, returnUrl: z.string().max(2048) });

/** The request read and checked, then `answer` with the database and Stripe: either failing gets the same answer. */
async function handle<T>(
  request: Request,
  slug: string,
  api: StripeApi | null,
  limit: SlidingLimit,
  question: z.ZodType<T>,
  answer: (app: AppInfo, asked: T, api: StripeApi) => Promise<Response>,
): Promise<Response> {
  const asked = await planRequest(request, slug, limit);
  if (asked instanceof Response) return asked;
  if (!api) return refuse(503, "not_on_sale");
  const parsed = question.safeParse(asked.body);
  if (!parsed.success) return refuse(400, "bad_request");
  try {
    return await answer(asked.app, parsed.data, api);
  } catch (err) {
    console.error(`[Plans] ${new URL(request.url).pathname} failed for ${asked.app.slug}:`, err instanceof Error ? err.message : err);
    return refuse(502, "unavailable");
  }
}

/** `POST plan-change { account, tier, interval }`. */
export const askPlanChange = (request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit) =>
  handle(request, slug, api, limit, changeQuestion, (app, { account, tier, interval }, api) => changePlan(app, account, { tier, interval }, api));

/** `POST plan-seats { account, extraSeats }`. */
export const askPlanSeats = (request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit) =>
  handle(request, slug, api, limit, seatsQuestion, (app, { account, extraSeats }, api) => changePlan(app, account, { extraSeats }, api));

/** `POST plan-portal { account, returnUrl }`: a Customer Portal session for the card, invoices and cancelling. Ended ones too, for the invoices. */
export const askPlanPortal = (request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit) =>
  handle(request, slug, api, limit, portalQuestion, async (app, { account, returnUrl }, api) => {
    if (!isOwnAddress(app, returnUrl)) return refuse(400, "bad_return_url");
    const sub = await currentSubscription(app.slug, account);
    if (!sub) return refuse(404, "none");
    return Response.json({ url: await api.portal(sub.stripeCustomerId, returnUrl) });
  });
