import { headers } from "next/headers";
import Link from "next/link";
import { apps, length, priceText } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { basePath } from "@/lib/apps/base";
import { isSellable } from "@/lib/payments/checkout";
import { addressKey } from "@/lib/client-ip";
import { tryCode } from "@/lib/payments/codes";
import { recurringFor } from "@/lib/payments/interval";
import { stripeApi } from "@/lib/payments/stripe";
import { renewalPromise } from "@/lib/payments/renewal-price";
import { CountryPrice } from "../country-price";
import { pageMetadata } from "../metadata";
import { MOVES } from "@/lib/licensing";

export const metadata = pageMetadata({ title: "Buy InziteAudio", description: "A licence for InziteAudio.", path: "/buy" });

/** Why the checkout route sent the buyer back. */
const problems: Record<string, string> = {
  consent: "Please tick the box to continue.",
  busy: "Too many tries. Please wait an hour.",
  code: "That code isn’t known or has ended. Check it, or leave it out to buy at the full price.",
  unavailable: "Payments aren’t working right now. Please try again later.",
};

export default async function BuyPage({ searchParams }: { searchParams: Promise<{ country?: string | string[]; problem?: string | string[]; code?: string | string[] }> }) {
  const app = await withTerms(apps.inziteaudio), price = priceText(app.pricePence), term = length(app.licenceDays);
  const recurring = recurringFor(app.licenceDays), promise = renewalPromise(app.renewalPrice ?? "bought").buy;
  const onSale = stripeApi() !== null && recurring !== null && isSellable(app);
  const { country, problem: sentBack, code: typed } = await searchParams;
  const tried = onSale && typed ? await tryCode(typed, app, addressKey((await headers()).get("x-real-ip") ?? "")) : null;
  const code = tried === "busy" ? null : tried;
  const problem = tried === "busy" ? "busy" : onSale && typed && !code ? "code" : sentBack;
  const portal = process.env.STRIPE_PORTAL_LOGIN_URL;
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-5xl font-bold tracking-tight">InziteAudio for {term}</h1>
      <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
        {/* On sale, the price with the buyer's VAT is below, and a second figure would only confuse. */}
        One licence{price && !onSale ? ` costs ${price} and` : ""} is for InziteAudio on {app.maxDevices === 1 ? "one Mac" : `up to ${app.maxDevices} Macs`}, for {term}. You can move it between your Macs whenever you like, and to {MOVES} more new ones a year. It works on real Macs with {app.requires}, not on virtual ones.
      </p>
      {typeof problem === "string" && problem !== "code" && Object.hasOwn(problems, problem) && (
        <p role="alert" className="mt-8 rounded-xl p-4 font-semibold ring-1 ring-(--ia-accent)">{problems[problem]}</p>
      )}
      {/* The app's Buy buttons open this page at #buy, so that the price and the Buy button come first. */}
      <section id="buy" className="scroll-mt-6">
      {onSale ? (
        <>
          <CountryPrice app={app} query={country} firstPence={code?.firstPence} renews={code?.renews} />
          {code ? (
            <p role="status" className="mt-4 text-sm">Code <strong>{code.code}</strong> is applied. <Link href="?#buy" className="text-(--ia-accent) underline underline-offset-4">Remove it</Link></p>
          ) : (
            <form method="get" action="#buy" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <label htmlFor="code">Have a code?</label>
              <input id="code" name="code" required maxLength={40} autoCapitalize="characters" autoComplete="off" className="w-40 rounded-lg bg-(--ia-field) px-3 py-1.5 uppercase ring-1 ring-(--ia-line-strong)" />
              <button className="cursor-pointer rounded-lg border border-current px-3 py-1.5">Apply</button>
            </form>
          )}
          {/* Here and not at the top, as applying a code scrolls to #buy. */}
          {problem === "code" && <p role="alert" className="mt-3 rounded-xl p-4 font-semibold ring-1 ring-(--ia-accent)">{problems.code}</p>}
          <p className="mt-6 leading-relaxed text-(--ia-soft)">
            {code && !code.renews ? `Ends after ${term}. It doesn’t renew, and nothing more is charged.` : <>Renews every {recurring.interval === "year" ? "year" : recurring.interval_count === 1 ? "day" : `${recurring.interval_count} days`} {code?.coupon ? promise.replace("this price", "the full price") : promise} until you cancel. We never raise your renewal price without an email at least 30 days before. You can cancel at any time.</>}
          </p>
          <form method="post" action={`/api/apps/${app.slug}/checkout`} className="mt-4">
            {code && <input type="hidden" name="code" value={code.code} />}
            <label className="flex items-start gap-3 leading-relaxed">
              <input type="checkbox" name="consent" value="yes" required className="mt-1.5 size-4 accent-(--ia-accent)" />
              I want InziteAudio now, and I understand I then lose the 14-day right to cancel.
            </label>
            <button type="submit" className="mt-6 cursor-pointer rounded-full bg-accent px-7 py-3.5 text-lg font-semibold text-[#06181e] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{/* One that renews is paid for later. */ code?.firstPence === 0 && !code.renews ? "Get it free" : "Buy"}</button>
          </form>
        </>
      ) : (
        <p className="mt-8 rounded-xl bg-(--ia-panel) p-6 leading-relaxed ring-1 ring-(--ia-line)">
          Licences are not on sale yet. <Link href={`${await basePath(app)}/support`} className="text-(--ia-accent) underline underline-offset-4">Write to us</Link> and we will tell you when they are.
        </p>
      )}
      </section>
      <h2 className="mt-14 text-2xl font-bold">Already have a key?</h2>
      <p className="mt-3 leading-relaxed text-(--ia-soft)">Open InziteAudio, choose Settings, and enter it under Licence. While your subscription runs, it renews by itself and your key goes on working. If it has ended, buying again gives you a new key.</p>
      {portal && (
        <p className="mt-3">
          <a href={portal} className="text-(--ia-accent) underline underline-offset-4">Manage your subscription</a>
        </p>
      )}
    </main>
  );
}
