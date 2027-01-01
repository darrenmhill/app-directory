import type { Plan, PlanSubscription, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/** What holds for all of a plan app's plans. The defaults apply until they are changed. */
export async function planSettings(app: string): Promise<{ selfServeMaxUsers: number; trialDays: number }> {
  const set = await prisma.planApp.findUnique({ where: { app }, select: { selfServeMaxUsers: true, trialDays: true } });
  return set ?? { selfServeMaxUsers: 5, trialDays: 0 };
}

export const listPlans = (app: string): Promise<Plan[]> => prisma.plan.findMany({ where: { app }, orderBy: { sortOrder: "asc" } });

export const findPlan = (app: string, tier: string): Promise<Plan | null> => prisma.plan.findUnique({ where: { app_tier: { app, tier } } });

/** Bought without talking to anyone: the most users it can have is within the limit. */
export function isSelfService(plan: Plan, settings: { selfServeMaxUsers: number }): boolean {
  return plan.maxUsers !== null && plan.maxUsers <= settings.selfServeMaxUsers;
}

/** In pence before VAT, or null if the plan isn't offered by that interval. A null extra takes no extra users. */
export function priceFor(plan: Plan, interval: "month" | "year"): { basePence: number; extraPence: number | null } | null {
  const monthly = interval === "month";
  const basePence = monthly ? plan.monthlyPence : plan.yearlyPence;
  return basePence === null ? null : { basePence, extraPence: monthly ? plan.extraUserMonthlyPence : plan.extraUserYearlyPence };
}

/** An organisation has at most one subscription that hasn't ended. */
export const liveSubscription = (app: string, account: string, db: Prisma.TransactionClient = prisma): Promise<PlanSubscription | null> =>
  db.planSubscription.findFirst({ where: { app, account, status: { not: "ended" } }, orderBy: { createdAt: "desc" } });

/** The one the app is told of: the live one, or else the newest that isn't a cancelled second one. */
export const currentSubscription = async (app: string, account: string, db: Prisma.TransactionClient = prisma): Promise<PlanSubscription | null> =>
  (await liveSubscription(app, account, db)) ??
  db.planSubscription.findFirst({ where: { app, account, duplicateOf: null }, orderBy: { createdAt: "desc" } });

/** Whether it has ever subscribed, ended or not: the trial is only for the first time. */
export const hasSubscribed = async (app: string, account: string): Promise<boolean> =>
  (await prisma.planSubscription.findFirst({ where: { app, account }, select: { id: true } })) !== null;
