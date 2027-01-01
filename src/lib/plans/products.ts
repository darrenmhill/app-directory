import type { Plan } from "@/generated/prisma/client";
import { findApp } from "@/lib/apps";
import type { StripeApi } from "@/lib/payments/stripe";
import { prisma } from "@/lib/prisma";

/** Whether the plan takes extra users at either interval. */
const takesExtraUsers = (plan: Plan) => plan.extraUserMonthlyPence !== null || plan.extraUserYearlyPence !== null;

/** What the plan's Stripe product is called: on Checkout, invoices and the portal. */
export const planProductName = (app: string, planName: string) => `${findApp(app)?.name ?? app} ${planName}`;

/**
 * The Stripe products a plan is billed under, made on first use: one per plan, and one for
 * extra users per app (only when the plan takes extra users). Stripe can't make a product
 * inline when a subscription is changed, so the IDs are kept here.
 *
 * Only the first caller's ID is stored (a conditional write), and everyone uses the stored
 * one. Two calls that race both make a product in Stripe, so the loser's is left unused
 * there: rare, and harmless.
 */
export async function ensurePlanProducts(app: string, plan: Plan, api: StripeApi): Promise<{ baseProductId: string; extraProductId: string | null }> {
  const appName = findApp(app)?.name ?? app;

  let baseProductId = (await prisma.plan.findUniqueOrThrow({ where: { id: plan.id }, select: { stripeProductId: true } })).stripeProductId;
  if (!baseProductId) {
    const made = await api.createProduct(planProductName(app, plan.name), { app, tier: plan.tier, role: "base" });
    await prisma.plan.updateMany({ where: { id: plan.id, stripeProductId: null }, data: { stripeProductId: made } });
    baseProductId = (await prisma.plan.findUniqueOrThrow({ where: { id: plan.id }, select: { stripeProductId: true } })).stripeProductId!;
  }

  if (!takesExtraUsers(plan)) return { baseProductId, extraProductId: null };

  // The settings row may not exist yet; making it keeps the defaults.
  // Not an upsert: two at once could both try to create it, and one would fail.
  await prisma.planApp.createMany({ data: { app }, skipDuplicates: true });
  let extraProductId = (await prisma.planApp.findUniqueOrThrow({ where: { app }, select: { extraProductId: true } })).extraProductId;
  if (!extraProductId) {
    const made = await api.createProduct(`${appName} extra user`, { app, role: "extra" });
    await prisma.planApp.updateMany({ where: { app, extraProductId: null }, data: { extraProductId: made } });
    extraProductId = (await prisma.planApp.findUniqueOrThrow({ where: { app }, select: { extraProductId: true } })).extraProductId!;
  }
  return { baseProductId, extraProductId };
}
