import type Stripe from "stripe";
import { appUrl, findLicenceApp, type AppInfo } from "../apps";
import { withTerms } from "../apps/terms";
import { getClientKey } from "../client-ip";
import { hashToken, hasLinkSecret } from "../licensing/key-link";
import { readCapped } from "../read-json";
import type { SlidingLimit } from "../sliding-limit";
import { boughtCookie, boughtToken } from "./bought";
import { recurringFor } from "./interval";
import { tryCode, type Code } from "./codes";
import { offerCheckout } from "./offers";
import type { StripeApi } from "./stripe";

const MAX_BODY_BYTES = 2048;

/** What Checkout is asked for. The app needs a price, and a licence length that Stripe can bill. `claim` is the hash of the browser's secret. */
export function checkoutParams(app: AppInfo, consentAt: Date, claim: string, code: Code | null = null, place?: string): Stripe.Checkout.SessionCreateParams {
  // Kept on the subscription too, which is what later events read.
  const metadata = { app: app.slug, kind: "licence", consentAt: consentAt.toISOString(), claim, ...code?.marks, ...(place ? { place } : {}) };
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
    ...(code?.coupon ? { discounts: [{ coupon: code.coupon }] } : {}),
    billing_address_collection: "required",
    // Free, and never billed after: nothing to take a card for.
    ...(code && code.firstPence === 0 && !code.renews ? { payment_method_collection: "if_required" as const } : {}),
    // So that an offer's place isn't held for a day, or paid long after its last one.
    ...(code?.offerId ? { expires_at: Math.floor(consentAt.getTime() / 1000) + 3600 } : {}),
    metadata,
    subscription_data: { metadata },
    success_url: `${appUrl(app)}/buy/thanks`,
    cancel_url: `${appUrl(app)}/buy${code ? `?code=${code.code}` : ""}`,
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

  const found = findLicenceApp(slug), app = found && (await withTerms(found));
  if (!app || !isSellable(app)) return refuse(404);

  const form = new URLSearchParams(body.toString("utf8")), typed = form.get("code")?.trim(), tried = typed ? await tryCode(typed, app, getClientKey(request)) : null, code = tried === "busy" ? null : tried;
  const back = (problem: string) => seeOther(`${appUrl(app)}/buy?problem=${problem}${code ? `&code=${code.code}` : ""}`);
  if (!api) return back("unavailable");
  if (!limit.allow(getClientKey(request))) return back("busy");
  if (form.get("consent") !== "yes") return back("consent");
  // The buyer expects a discount, so never the full price without a word.
  if (tried === "busy") return back("busy");
  if (typed && !code) return back("code");

  try {
    const token = await boughtToken(request);
    const params = (place?: string) => checkoutParams(app, new Date(), hashToken(token), code, place);
    const url = code?.offerId ? await offerCheckout(code.offerId, params, api) : await api.checkout(params());
    if (!url) return seeOther(`${appUrl(app)}/buy?problem=code`);
    return seeOther(url, { "Set-Cookie": boughtCookie(token) });
  } catch (err) {
    console.error(`[Checkout] No session for ${app.slug}:`, err instanceof Error ? err.message : err);
    return back("unavailable");
  }
}
