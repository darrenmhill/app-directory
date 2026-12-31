import Link from "next/link";
import { apps, length, priceText } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { basePath } from "@/lib/apps/base";
import { isSellable } from "@/lib/payments/checkout";
import { recurringFor } from "@/lib/payments/interval";
import { stripeApi } from "@/lib/payments/stripe";
import { CountryPrice } from "../country-price";
import { pageMetadata } from "../metadata";

export const metadata = pageMetadata({ title: "Buy InziteAudio", description: "A licence for InziteAudio.", path: "/buy" });

/** Why the checkout route sent the buyer back. */
const problems: Record<string, string> = {
  consent: "Please tick the box to continue.",
  busy: "Too many tries. Please wait an hour.",
  unavailable: "Payments aren’t working right now. Please try again later.",
};

export default async function BuyPage({ searchParams }: { searchParams: Promise<{ country?: string | string[]; problem?: string | string[] }> }) {
  const app = await withTerms(apps.inziteaudio), price = priceText(app.pricePence), term = length(app.licenceDays);
  const recurring = recurringFor(app.licenceDays);
  const onSale = stripeApi() !== null && recurring !== null && isSellable(app);
  const { country, problem } = await searchParams;
  const portal = process.env.STRIPE_PORTAL_LOGIN_URL;
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-5xl font-bold tracking-tight">InziteAudio for {term}</h1>
      <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
        {/* On sale, the price with the buyer's VAT is below, and a second figure would only confuse. */}
        One licence{price && !onSale ? ` costs ${price} and` : ""} is for InziteAudio on {app.maxDevices === 1 ? "one Mac" : `up to ${app.maxDevices} Macs`}, for {term}. You can move it to another Mac whenever you like.
      </p>
      {typeof problem === "string" && Object.hasOwn(problems, problem) && (
        <p role="alert" className="mt-8 rounded-xl p-4 font-semibold ring-1 ring-(--ia-accent)">{problems[problem]}</p>
      )}
      {/* The app's Buy buttons open this page at #buy, so that the price and the Buy button come first. */}
      <section id="buy" className="scroll-mt-6">
      {onSale ? (
        <>
          <CountryPrice app={app} query={country} />
          <p className="mt-6 leading-relaxed text-(--ia-soft)">
            Renews every {recurring.interval === "year" ? "year" : recurring.interval_count === 1 ? "day" : `${recurring.interval_count} days`} at this price until you cancel. You can cancel at any time.
          </p>
          <form method="post" action={`/api/apps/${app.slug}/checkout`} className="mt-4">
            <label className="flex items-start gap-3 leading-relaxed">
              <input type="checkbox" name="consent" value="yes" required className="mt-1.5 size-4 accent-(--ia-accent)" />
              I want InziteAudio now, and I understand I then lose the 14-day right to cancel.
            </label>
            <button type="submit" className="mt-6 cursor-pointer rounded-full bg-accent px-7 py-3.5 text-lg font-semibold text-[#06181e] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">Buy</button>
          </form>
        </>
      ) : (
        <p className="mt-8 rounded-xl bg-(--ia-panel) p-6 leading-relaxed ring-1 ring-(--ia-line)">
          Licences are not on sale yet. <Link href={`${await basePath(app)}/support`} className="text-(--ia-accent) underline underline-offset-4">Write to us</Link> and we will tell you when they are.
        </p>
      )}
      </section>
      <h2 className="mt-14 text-2xl font-bold">Already have a key?</h2>
      <p className="mt-3 leading-relaxed text-(--ia-soft)">Open InziteAudio, choose Settings, and enter it under Licence. While your subscription runs, it renews by itself and your key goes on working. If it has ended, buying again gives you a new key: we email you a link to it.</p>
      {portal && (
        <p className="mt-3">
          <a href={portal} className="text-(--ia-accent) underline underline-offset-4">Manage your subscription</a>
        </p>
      )}
    </main>
  );
}
