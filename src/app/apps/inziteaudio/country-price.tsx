import { cookies, headers } from "next/headers";
import type { AppInfo } from "@/lib/apps";
import { pickCountry } from "@/lib/payments/country";
import { stripeApi } from "@/lib/payments/stripe";
import { priceLine, quote } from "@/lib/payments/vat-quote";
import { CountryMenu } from "./country-menu";

/** The price with the VAT of the visitor's country, which they can change. `query` is the address's `country`. */
export async function CountryPrice({ app, query }: { app: AppInfo; query?: string | string[] }) {
  if (app.pricePence === null) return null;
  const code = pickCountry({ query, cookie: (await cookies()).get("country")?.value, acceptLanguage: (await headers()).get("accept-language") });
  const line = priceLine(await quote(app, code, stripeApi()), app.licenceDays);
  return (
    <div className="mt-6">
      <p className="text-2xl font-bold tracking-tight">{line}</p>
      <p className="mt-1 text-sm">The final price depends on your billing address.</p>
      <CountryMenu value={code} />
    </div>
  );
}
