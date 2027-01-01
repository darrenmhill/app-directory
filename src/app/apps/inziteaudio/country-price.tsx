import { cookies, headers } from "next/headers";
import type { AppInfo } from "@/lib/apps";
import { pickCountry } from "@/lib/payments/country";
import { discounted } from "@/lib/payments/partner-terms";
import { stripeApi } from "@/lib/payments/stripe";
import { firstPriceLine, priceLine, quote } from "@/lib/payments/vat-quote";
import { CountryMenu } from "./country-menu";

/** The price with the VAT of the visitor's country, which they can change. `query` is the address's `country`, `discount` what a partner's code takes off the first payment. */
export async function CountryPrice({ app, query, discount = 0 }: { app: AppInfo; query?: string | string[]; discount?: number }) {
  if (app.pricePence === null) return null;
  const code = pickCountry({ query, cookie: (await cookies()).get("country")?.value, acceptLanguage: (await headers()).get("accept-language") });
  const line = priceLine(await quote(app, code, stripeApi()), app.licenceDays);
  const first = discount > 0 ? firstPriceLine(await quote({ ...app, pricePence: discounted(app.pricePence, discount) }, code, stripeApi()), app.licenceDays) : null;
  return (
    <div className="mt-6">
      <p className="text-2xl font-bold tracking-tight">{first ?? line}</p>
      {first && <p className="mt-1 font-semibold">Then {line}</p>}
      <p className="mt-1 text-sm">The final price depends on your billing address.</p>
      <CountryMenu value={code} />
    </div>
  );
}
