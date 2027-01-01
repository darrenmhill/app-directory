import { cookies, headers } from "next/headers";
import type { AppInfo } from "@/lib/apps";
import { pickCountry } from "@/lib/payments/country";
import { stripeApi } from "@/lib/payments/stripe";
import { firstPriceLine, priceLine, quote } from "@/lib/payments/vat-quote";
import { CountryMenu } from "./country-menu";

/** The price with the VAT of the visitor's country, which they can change. `query` is the address's `country`, `firstPence` the first payment before VAT, when a code makes it another, and `renews` whether more follow. */
export async function CountryPrice({ app, query, firstPence, renews = true }: { app: AppInfo; query?: string | string[]; firstPence?: number; renews?: boolean }) {
  if (app.pricePence === null) return null;
  const code = pickCountry({ query, cookie: (await cookies()).get("country")?.value, acceptLanguage: (await headers()).get("accept-language") });
  const line = priceLine(await quote(app, code, stripeApi()), app.licenceDays);
  const first = firstPence !== undefined && (firstPence !== app.pricePence || !renews) ? firstPriceLine(await quote({ ...app, pricePence: firstPence }, code, stripeApi()), app.licenceDays, renews) : null;
  return (
    <div className="mt-6">
      <p className="text-2xl font-bold tracking-tight">{first ?? line}</p>
      {first && renews && <p className="mt-1 font-semibold">Then {line}</p>}
      {(firstPence !== 0 || renews) && (
        <>
          <p className="mt-1 text-sm">The final price depends on your billing address.</p>
          <CountryMenu value={code} />
        </>
      )}
    </div>
  );
}
