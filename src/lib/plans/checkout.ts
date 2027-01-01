// A plan is bought at Stripe Checkout, which the app's server asks for on behalf of an organisation.
import type { Plan } from "@/generated/prisma/client";
import type Stripe from "stripe";
import { z } from "zod";
import type { AppInfo } from "../apps";
import { priceData, type PlanInterval, type PlanItems, type StripeApi } from "../payments/stripe";
import type { SlidingLimit } from "../sliding-limit";
import { ACCOUNT_PATTERN, planEnv, planRequest, refuse } from "./api-auth";
import { findPlan, hasSubscribed, isSelfService, liveSubscription, planSettings, priceFor } from "./plans";
import { ensurePlanProducts } from "./products";

const question = z.object({
  account: z.string().regex(ACCOUNT_PATTERN),
  email: z.email().max(254),
  tier: z.string().min(1).max(64),
  interval: z.enum(["month", "year"]),
  extraSeats: z.int().min(0).default(0),
  returnUrl: z.string().max(2048),
  // The app shows the consent box, so it says here that it was ticked.
  consent: z.literal(true),
});

export interface PlanCheckoutInput { account: string; email: string; interval: PlanInterval; extraSeats: number; returnUrl: string }

/** What Checkout is asked for. The plan must be offered by that interval, extra users too if there are any. */
export function planCheckoutParams(
  app: AppInfo,
  plan: Plan,
  settings: { trialDays: number },
  input: PlanCheckoutInput,
  products: { baseProductId: string; extraProductId: string | null },
  consentAt: Date,
): Stripe.Checkout.SessionCreateParams {
  const { account, email, interval, extraSeats, returnUrl } = input;
  const { basePence, extraPence } = priceFor(plan, interval)!;
  const base: PlanItems["base"] = { productId: products.baseProductId, unitAmount: basePence, interval };
  const lines: Stripe.Checkout.SessionCreateParams.LineItem[] = [{ quantity: 1, price_data: priceData(base) }];
  if (extraSeats > 0) {
    lines.push({ quantity: extraSeats, price_data: priceData({ productId: products.extraProductId!, unitAmount: extraPence!, interval }) });
  }

  // Kept on the subscription too, which is what later events read.
  const metadata = { app: app.slug, kind: "plan", account, tier: plan.tier, consentAt: consentAt.toISOString() };
  const back = (billing: "done" | "cancelled") => {
    const url = new URL(returnUrl);
    url.searchParams.set("billing", billing);
    return url.href;
  };
  return {
    mode: "subscription",
    line_items: lines,
    automatic_tax: { enabled: true },
    // Inzite Ltd is the seller, as for licences; an account can have Managed Payments on by default.
    managed_payments: { enabled: false },
    billing_address_collection: "required",
    customer_email: email,
    client_reference_id: account,
    metadata,
    subscription_data: { metadata, trial_period_days: settings.trialDays || undefined },
    success_url: back("done"),
    cancel_url: back("cancelled"),
  };
}

/** Only back to the app itself: exactly its origin. */
export function isOwnAddress(app: AppInfo, address: string): boolean {
  const own = planEnv("PLAN_APP_ORIGIN", app.slug) ?? "";
  return URL.canParse(own) && URL.canParse(address) && /^https?:$/.test(new URL(address).protocol) && new URL(address).origin === new URL(own).origin;
}

/** Answers the address of a Checkout page for the organisation, or why there is none. */
export async function startPlanCheckout(request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit): Promise<Response> {
  const asked = await planRequest(request, slug, limit);
  if (asked instanceof Response) return asked;
  const { app } = asked;
  if (!api) return refuse(503, "not_on_sale");

  const parsed = question.safeParse(asked.body);
  if (!parsed.success) return refuse(400, "bad_request");
  const { tier, ...input } = parsed.data;
  if (!isOwnAddress(app, input.returnUrl)) return refuse(400, "bad_return_url");

  // From here on the database and Stripe are needed: either failing gets the same answer.
  try {
    const plan = await findPlan(app.slug, tier);
    const price = plan?.isOnSale ? priceFor(plan, input.interval) : null;
    if (!plan || !price) return refuse(404, "no_such_plan");

    const settings = await planSettings(app.slug);
    // A self-service plan's most users is within the app's limit, so it is the only limit on seats.
    const tooMany = () => input.extraSeats > 0 && (price.extraPence === null || plan.includedUsers + input.extraSeats > plan.maxUsers!);
    if (!isSelfService(plan, settings) || tooMany()) return refuse(403, "contact_us");
    if (await liveSubscription(app.slug, input.account)) return refuse(409, "already_subscribed");

    const trialDays = (await hasSubscribed(app.slug, input.account)) ? 0 : settings.trialDays;
    const products = await ensurePlanProducts(app.slug, plan, api);
    return Response.json({ url: await api.checkout(planCheckoutParams(app, plan, { trialDays }, input, products, new Date())) });
  } catch (err) {
    console.error(`[Checkout] No plan session for ${app.slug}:`, err instanceof Error ? err.message : err);
    return refuse(502, "unavailable");
  }
}
