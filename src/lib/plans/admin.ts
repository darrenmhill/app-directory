// What the admin panel does with plans and their subscriptions. A PlanSubscription is never
// written here: the admin's cancellations only ask Stripe, and the webhook stores what it says.
import type { PlanSubscription, Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import type { AppInfo } from "../apps";
import { dashboardUrl, type StripeApi } from "../payments/stripe";
import { prisma } from "../prisma";
import { currentSubscription, listPlans, planSettings } from "./plans";
import { planProductName } from "./products";
import { lockOrganisation, stateBody } from "./state";

const PER_PAGE = 50;

const whole = (what: string, least: number, most: number) => {
  const error = `${what} must be a whole number from ${least} to ${most}.`;
  return z.int({ error }).min(least, { error }).max(most, { error });
};
/** In pence before VAT; null when it isn't offered. */
const price = (what: string) => whole(`${what}, in pence,`, 0, 10_000_000).nullable();

const planShape = z
  .object({
    tier: z.string({ error: "The tier is 1 to 32 of a–z, 0–9 and -." }).regex(/^[a-z0-9-]{1,32}$/, "The tier is 1 to 32 of a–z, 0–9 and -."),
    name: z.string({ error: "Give it a name." }).trim().min(1, "Give it a name.").max(60, "The name can be at most 60 characters."),
    includedUsers: whole("Included users", 1, 100_000),
    maxUsers: whole("Most users", 1, 100_000).nullable(),
    monthlyPence: price("The monthly price"),
    yearlyPence: price("The yearly price"),
    extraUserMonthlyPence: price("The monthly price of an extra user"),
    extraUserYearlyPence: price("The yearly price of an extra user"),
    sortOrder: whole("The order", 0, 1000),
    isOnSale: z.boolean({ error: "Say whether it is on sale." }),
  })
  .refine((p) => p.maxUsers === null || p.maxUsers >= p.includedUsers, { error: "Most users can’t be less than the included users." })
  .refine((p) => !p.isOnSale || p.monthlyPence !== null || p.yearlyPence !== null, { error: "A plan on sale needs a monthly or a yearly price." });

const settingsShape = z.object({
  selfServeMaxUsers: whole("The self-service limit", 0, 100_000),
  // Stripe's longest trial is 730 days
  trialDays: whole("The trial, in days,", 0, 730),
});

export type PlanInput = z.infer<typeof planShape>;

export function checkPlan(input: unknown): { plan: PlanInput } | { error: string } {
  const parsed = planShape.safeParse(input);
  return parsed.success ? { plan: parsed.data } : { error: parsed.error.issues[0].message };
}

const refuse = (status: number, error: string) => Response.json({ error }, { status });
const done = () => Response.json({ ok: true });
const reason = (err: unknown) => (err instanceof Error ? err.message : "no reason given");

export async function plansOf(app: AppInfo) {
  const [settings, plans] = await Promise.all([planSettings(app.slug), listPlans(app.slug)]);
  return { app, settings, plans };
}

export async function savePlanSettings(app: AppInfo, input: unknown): Promise<Response> {
  const parsed = settingsShape.safeParse(input);
  if (!parsed.success) return refuse(400, parsed.error.issues[0].message);
  await prisma.planApp.upsert({ where: { app: app.slug }, create: { app: app.slug, ...parsed.data }, update: parsed.data });
  return done();
}

export async function createPlan(app: AppInfo, input: unknown): Promise<Response> {
  const checked = checkPlan(input);
  if ("error" in checked) return refuse(400, checked.error);
  const { count } = await prisma.plan.createMany({ data: { app: app.slug, ...checked.plan }, skipDuplicates: true });
  return count ? done() : refuse(409, `There is already a plan for the tier ${checked.plan.tier}.`);
}

/** Not ended (a second subscription is stored as ended), and on the tier or waiting to move to it. */
const liveOnTier = (app: string, tier: string, db: Prisma.TransactionClient = prisma) =>
  db.planSubscription.findMany({
    where: { app, status: { not: "ended" }, duplicateOf: null, OR: [{ tier }, { pendingTier: tier }] },
    // One order for the organisations' locks, so that two saves never wait for each other
    orderBy: [{ account: "asc" }, { id: "asc" }],
  });

type Users = Pick<PlanInput, "includedUsers" | "maxUsers">;

/** The live subscriptions on the tier, as stored once each one's organisation is locked until the transaction ends. */
async function lockedOnTier(tx: Prisma.TransactionClient, app: string, tier: string) {
  const locked = new Set<string>();
  // Read again after waiting for locks: an event may have been stored meanwhile, or another organisation may have joined
  for (;;) {
    const subs = await liveOnTier(app, tier, tx);
    const fresh = subs.filter((s) => !locked.has(s.account));
    if (!fresh.length) return subs;
    for (const { account } of fresh) {
      await lockOrganisation(tx, app, account);
      locked.add(account);
    }
  }
}

/** Whether the change takes this subscription further above the most users, now or once its waiting change is made. */
function isWorse(s: PlanSubscription, tier: string, before: Users, after: Users) {
  const over = ({ includedUsers, maxUsers }: Users, extra: number) => (maxUsers === null ? 0 : Math.max(0, includedUsers + extra - maxUsers));
  const worse = (extra: number) => over(after, extra) > over(before, extra);
  return (s.tier === tier && worse(s.extraSeats)) || ((s.pendingTier ?? s.tier) === tier && worse(s.pendingExtraSeats ?? s.extraSeats));
}

/** Thrown inside the save's transaction, to undo it and answer this. */
class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * The tier stays as it was made: subscriptions, and the app, know the plan by it.
 *
 * Other included or most users count at once for the live subscriptions on the plan. Under their
 * organisations' locks, so that nothing is stored for them meanwhile: the change is refused if it
 * takes any of them further above the most (one already above doesn't stop a change that leaves
 * it no worse), and otherwise a notice for each is queued with the plan. The notice has the
 * subscription's current version (the app applies that again): only the webhook writes the
 * subscription.
 *
 * A new name goes to the plan's Stripe product first, if it has one, so that a failure there
 * leaves the plan as it was. If the plan then can't be saved, the product gets its old name back.
 * `api` is null when Stripe is not set up; only such a renaming needs it.
 */
export async function savePlan(app: AppInfo, id: string, input: unknown, api: StripeApi | null): Promise<Response> {
  const stored = await prisma.plan.findFirst({ where: { id, app: app.slug } });
  if (!stored) return refuse(404, "Not found");
  const checked = checkPlan({ ...(input as object), tier: stored.tier });
  if ("error" in checked) return refuse(400, checked.error);

  const data = checked.plan;
  const usersChange = data.includedUsers !== stored.includedUsers || data.maxUsers !== stored.maxUsers;
  const productId = data.name !== stored.name ? stored.stripeProductId : null;
  if (productId && !api) return refuse(503, "Payments are not set up, so the plan can’t be renamed in Stripe.");

  let renamed = false;
  try {
    await prisma.$transaction(
      async (tx) => {
        const subs = usersChange ? await lockedOnTier(tx, app.slug, stored.tier) : [];
        const count = subs.filter((s) => isWorse(s, stored.tier, stored, data)).length;
        if (count) {
          const who = count === 1 ? "1 subscription has" : `${count} subscriptions have`;
          throw new Refusal(409, `${who} more users than that would allow, so nothing was saved.`);
        }
        if (productId) {
          try {
            await api!.renameProduct(productId, planProductName(app.slug, data.name));
          } catch (err) {
            console.error(`[Stripe] Renaming the product of plan ${app.slug}/${stored.tier} failed:`, reason(err));
            throw new Refusal(502, `Stripe did not rename the product, so nothing was saved: ${reason(err)}`);
          }
          renamed = true;
        }
        await tx.plan.update({ where: { id }, data });
        for (const sub of subs) {
          // Dated after the lock, so that it is newer than any notice of this version
          const now = new Date();
          await tx.planNotice.create({ data: { app: sub.app, account: sub.account, version: sub.version, body: await stateBody(tx, sub), createdAt: now, nextAttemptAt: now } });
        }
      },
      // A lock can be held while Stripe is asked, for up to 40 s
      { timeout: 60_000 },
    );
  } catch (err) {
    if (err instanceof Refusal) return refuse(err.status, err.message);
    console.error(`[Plans] Saving plan ${app.slug}/${stored.tier} failed:`, reason(err));
    if (renamed) {
      try {
        await api!.renameProduct(productId!, planProductName(app.slug, stored.name));
      } catch (again) {
        console.error(`[Stripe] Product ${productId} keeps the new name although plan ${app.slug}/${stored.tier} was not saved; rename it back to "${planProductName(app.slug, stored.name)}":`, reason(again));
      }
    }
    return refuse(500, `The plan was not saved: ${reason(err)}`);
  }
  return done();
}

/** A page of subscriptions, newest first, each with its organisation's unsent notices. */
export async function listSubscriptions({ app, page }: { app?: string; page: number }) {
  const where = { app: app || undefined };
  const [found, count] = await Promise.all([
    prisma.planSubscription.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PER_PAGE, take: PER_PAGE }),
    prisma.planSubscription.count({ where }),
  ]);
  const apps = [...new Set(found.map((s) => s.app))];
  const [plans, notices] = await Promise.all([
    prisma.plan.findMany({ where: { app: { in: apps } } }),
    prisma.planNotice.groupBy({
      by: ["app", "account"],
      where: { sentAt: null, app: { in: apps }, account: { in: found.map((s) => s.account) } },
      _count: { _all: true },
    }),
  ]);
  const rows = found.map((sub) => {
    const plan = plans.find((p) => p.app === sub.app && p.tier === sub.tier);
    return {
      ...sub,
      // Null when the tier is no longer in the plans table
      seats: plan ? plan.includedUsers + sub.extraSeats : null,
      unsent: notices.find((n) => n.app === sub.app && n.account === sub.account)?._count._all ?? 0,
      stripeUrl: dashboardUrl("subscriptions", sub.stripeSubscriptionId),
    };
  });
  return { rows, count };
}

export type SubscriptionRow = Awaited<ReturnType<typeof listSubscriptions>>["rows"][number];
export type SubscriptionAction = "cancel-at-period-end" | "cancel-now" | "send-state";

/** `api` is null when Stripe is not set up; sending the state again doesn't need it. */
export async function actOnPlanSubscription(id: string, action: SubscriptionAction, api: StripeApi | null): Promise<Response> {
  const sub = await prisma.planSubscription.findUnique({ where: { id } });
  if (!sub) return refuse(404, "Not found");
  if (action === "send-state") return sendState(sub.app, sub.account, id);

  if (sub.status === "ended") return refuse(409, "This subscription has ended.");
  if (!api) return refuse(503, "Payments are not set up");
  let dropped = false;
  try {
    if (action === "cancel-now") await api.cancelNow(sub.stripeSubscriptionId);
    else {
      // Stripe refuses to cancel at the period's end while a schedule holds a waiting change
      const { scheduleId } = await api.planSubscription(sub.stripeSubscriptionId);
      if (scheduleId) {
        await api.releasePlanSchedule(scheduleId);
        dropped = true;
      }
      await api.stopRenewal(sub.stripeSubscriptionId);
    }
  } catch (err) {
    console.error(`[Stripe] ${action} for plan subscription ${id} failed:`, reason(err));
    return refuse(502, `Stripe did not make the change: ${reason(err)}${dropped ? ". The change that was waiting has been dropped." : ""}`);
  }
  return done();
}

/**
 * Queues what the organisation's subscription is now, under the version it already has: for an
 * app that lost a notice. Nothing of the subscription changes.
 */
async function sendState(app: string, account: string, id: string): Promise<Response> {
  try {
    return await prisma.$transaction(async (tx) => {
      // So that the state read and its version belong together
      await lockOrganisation(tx, app, account);
      const current = await currentSubscription(app, account, tx);
      if (current?.id !== id) return refuse(409, "The app is told of another subscription of this organisation: send that one.");
      await tx.planNotice.create({ data: { app, account, version: current.version, body: await stateBody(tx, current), nextAttemptAt: new Date() } });
      return done();
    });
  } catch (err) {
    console.error(`[Plans] Sending the state of plan subscription ${id} again failed:`, reason(err));
    return refuse(500, reason(err));
  }
}
