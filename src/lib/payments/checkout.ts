import type Stripe from "stripe";
import { appUrl, findApp, type AppInfo } from "../apps";
import { withTerms } from "../apps/terms";
import { getClientKey } from "../client-ip";
import { hashToken, hasLinkSecret } from "../licensing/key-link";
import { readCapped } from "../read-json";
import type { SlidingLimit } from "../sliding-limit";
import { boughtCookie, boughtToken } from "./bought";
import { recurringFor } from "./interval";
import type { StripeApi } from "./stripe";

const MAX_BODY_BYTES = 2048;

/** What Checkout is asked for. The app needs a price, and a licence length that Stripe can bill. `claim` is the hash of the browser's secret. */
export function checkoutParams(app: AppInfo, consentAt: Date, claim: string): Stripe.Checkout.SessionCreateParams {
  // Kept on the subscription too, which is what later events read.
  const metadata = { app: app.slug, consentAt: consentAt.toISOString(), claim };
  return {
    mode: "subscription",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "gbp",
          unit_amount: app.pricePence!,
          tax_behavior: "exclusive",
          recurring: recurringFor(app.licenceDays)!,
          product_data: { name: `${app.name} licence` },
        },
      },
    ],
    automatic_tax: { enabled: true },
    // Inzite Ltd is the seller, with its own VAT number. Managed Payments would make it Stripe, and an account can have that on by default.
    managed_payments: { enabled: false },
    billing_address_collection: "required",
    metadata,
    subscription_data: { metadata },
    success_url: `${appUrl(app)}/buy/thanks`,
    cancel_url: `${appUrl(app)}/buy`,
  };
}

/** Whether it can be sold: a price, a licence length Stripe can bill, and a way to send the key. */
export function isSellable(app: AppInfo): boolean {
  return app.pricePence !== null && recurringFor(app.licenceDays) !== null && hasLinkSecret();
}

const refuse = (status: number) => new Response(null, { status });
const seeOther = (url: string, headers: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: url, ...headers } });

/** Takes the buy page's form and sends the buyer on to Checkout, or back to the page with the problem. */
export async function startCheckout(request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit): Promise<Response> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) return refuse(415);
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (!body) return refuse(413);

  const found = findApp(slug), app = found && (await withTerms(found));
  if (!app || !isSellable(app)) return refuse(404);

  const back = (problem: string) => seeOther(`${appUrl(app)}/buy?problem=${problem}`);
  if (!api) return back("unavailable");
  if (!limit.allow(getClientKey(request))) return back("busy");
  if (new URLSearchParams(body.toString("utf8")).get("consent") !== "yes") return back("consent");

  try {
    const token = await boughtToken(request);
    return seeOther(await api.checkout(checkoutParams(app, new Date(), hashToken(token))), { "Set-Cookie": boughtCookie(token) });
  } catch (err) {
    console.error(`[Checkout] No session for ${app.slug}:`, err instanceof Error ? err.message : err);
    return back("unavailable");
  }
}
