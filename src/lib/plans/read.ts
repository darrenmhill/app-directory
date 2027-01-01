// What a plan app can read: its plans on sale (public), and an organisation's state, signed as notices are.
import { findApp } from "../apps";
import { getClientKey } from "../client-ip";
import { prisma } from "../prisma";
import type { SlidingLimit } from "../sliding-limit";
import { planCaller, refuse } from "./api-auth";
import { currentSubscription, isSelfService, listPlans, planSettings } from "./plans";
import { signState, stateBody } from "./state";

const accountPattern = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * `GET plan?account=…`, with the app's secret: `{ state, signature }`, where `state` is the exact
 * text a notice would carry for the organisation's current subscription (the live one, or else
 * the newest) and `signature` is its signature. 404 `none` when it has never subscribed.
 */
export async function askPlanState(request: Request, slug: string, limit: SlidingLimit): Promise<Response> {
  const app = await planCaller(request, slug, limit);
  if (app instanceof Response) return app;
  const account = new URL(request.url).searchParams.get("account");
  if (!account || !accountPattern.test(account)) return refuse(400, "bad_request");
  try {
    const sub = await currentSubscription(app.slug, account);
    if (!sub) return refuse(404, "none");
    const state = await stateBody(prisma, sub);
    return Response.json({ state, signature: signState(state) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error(`[Plans] No state for ${app.slug}/${account}:`, err instanceof Error ? err.message : err);
    return refuse(502, "unavailable");
  }
}

/**
 * `GET plans`, public: the plans on sale with their prices in pence before VAT, for the app's own
 * pages. A plan that isn't self-service is "Contact us". Limited per visitor.
 */
export async function publicPlans(request: Request, slug: string, limit: SlidingLimit): Promise<Response> {
  const app = findApp(slug);
  if (app?.kind !== "plan") return refuse(404, "not_found");
  if (!limit.allow(getClientKey(request))) return refuse(429, "busy");
  try {
    const [settings, plans] = await Promise.all([planSettings(app.slug), listPlans(app.slug)]);
    const body = {
      selfServeMaxUsers: settings.selfServeMaxUsers,
      trialDays: settings.trialDays,
      plans: plans
        .filter((plan) => plan.isOnSale)
        .map((plan) => ({
          tier: plan.tier,
          name: plan.name,
          includedUsers: plan.includedUsers,
          maxUsers: plan.maxUsers,
          monthlyPence: plan.monthlyPence,
          yearlyPence: plan.yearlyPence,
          extraUserMonthlyPence: plan.extraUserMonthlyPence,
          extraUserYearlyPence: plan.extraUserYearlyPence,
          selfService: isSelfService(plan, settings),
        })),
    };
    return Response.json(body, { headers: { "Cache-Control": "public, max-age=300" } });
  } catch (err) {
    console.error(`[Plans] No plans for ${app.slug}:`, err instanceof Error ? err.message : err);
    return refuse(502, "unavailable");
  }
}
