import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { codeLinks, findApp, priceText } from "@/lib/apps";
import { CopyLink } from "../../admin/copy-link";
import { partnerMetadata } from "../metadata";
import { partnerByToken, statement, WAIT_DAYS } from "@/lib/payments/partners";
import { PAYEE_COUNTRIES, refreshPayee } from "@/lib/payments/payout-setup";
import { stripeApi } from "@/lib/payments/stripe";

export const dynamic = "force-dynamic";

// The address is a secret, so kept out of search results. src/middleware.ts keeps it out of caches and referrers.
export const metadata: Metadata = partnerMetadata;

const money = (pence: number) => (pence < 0 ? `−${priceText(-pence)}` : pence === 0 ? "£0" : priceText(pence));
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Why the payout form sent the partner back. */
const problems: Record<string, string> = {
  details: "Please check your email, your country, and whether you are a person or a company.",
  busy: "Too many tries. Please wait an hour.",
  unavailable: "Stripe’s form can’t be opened right now. Please try again later, or tell us.",
};
const field = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900";

/** What a partner's code has sold and earned, with nothing about who bought. */
export default async function PartnerPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ payout?: string | string[] }> }) {
  const { token } = await params, { payout } = await searchParams;
  const partner = await partnerByToken(token);
  if (!partner) notFound();
  const { sales, waitingPence, owedPence, paidPence, months } = await statement(partner.id), payee = await refreshPayee(partner, stripeApi());
  const app = findApp(partner.app), links = app && partner.isActive ? codeLinks(app, partner.code) : [];
  const problem = typeof payout === "string" && Object.hasOwn(problems, payout) ? problems[payout] : null;
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-12">
      <h1 className="text-3xl font-bold">{partner.name}</h1>
      <p className="mt-2">Your code for {findApp(partner.app)?.name ?? partner.app} is <strong className="font-mono">{partner.code}</strong>{partner.isActive ? "" : ", which is switched off at the moment"}. {partner.discountPercent > 0 && `Buyers get ${partner.discountPercent}% off their first payment. `}You earn {partner.sharePercent}% of that payment before VAT.</p>
      <dl className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([["Sales", sales], [`In their first ${WAIT_DAYS} days`, money(waitingPence)], ["Owed to you", money(owedPence)], ["Paid to you", money(paidPence)]] as const).map(([title, value]) => (
          <div key={title} className="rounded-xl bg-white p-4 text-gray-900 shadow-sm"><dt className="text-xs text-gray-600">{title}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd></div>
        ))}
      </dl>
      {links.length > 0 && (
        <section className="mt-8 rounded-xl bg-white p-5 text-gray-900 shadow-sm">
          <h2 className="text-lg font-semibold">Your links</h2>
          <p className="mt-2 text-sm">Each has your code in it. Choose the page that suits your audience.</p>
          <ul className="mt-4 grid gap-3 text-sm">
            {links.map(([name, url]) => (
              <li key={name} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="w-32 font-semibold">{name}</span>
                <a href={url} className="mr-auto break-all text-accent-dark underline underline-offset-4">{url}</a>
                <CopyLink url={url}>Copy</CopyLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="mt-8 rounded-xl bg-white p-5 text-gray-900 shadow-sm">
        <h2 className="text-lg font-semibold">Getting paid</h2>
        {payee === "ready" ? (
          <p className="mt-2 text-sm">Stripe has your bank details, so we can pay you. To change them, please write to us.</p>
        ) : (
          <>
            <p className="mt-2 text-sm">{payee === "started" ? "Stripe still needs something from you, or is checking what you entered. If you haven’t finished, continue here." : "We pay you through Stripe. Tell us where to start, then enter your bank details on Stripe’s own secure form. We never see them."}</p>
            {problem && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{problem}</p>}
            <form method="post" action={`/api/partner/${token}/payout`} className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              {payee === "none" && (
                <>
                  <label>Your email<input name="email" type="email" required maxLength={200} autoComplete="email" className={field} /></label>
                  <label>Country of your bank account<select name="country" defaultValue="GB" className={field}>{PAYEE_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
                  <fieldset className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
                    <legend className="mb-1">Who is paid?</legend>
                    <label className="flex items-center gap-2"><input type="radio" name="kind" value="person" required /> Me, as a person</label>
                    <label className="flex items-center gap-2"><input type="radio" name="kind" value="company" required /> A company</label>
                  </fieldset>
                </>
              )}
              <button className="cursor-pointer justify-self-start rounded-lg bg-accent-dark px-4 py-2 font-medium text-white hover:opacity-90">{payee === "started" ? "Continue with Stripe" : "Set up payouts with Stripe"}</button>
            </form>
          </>
        )}
      </section>
      {months.length > 0 && (
        <table className="mt-8 w-full overflow-hidden rounded-xl bg-white text-left text-gray-900 shadow-sm">
          <thead className="text-xs text-gray-600"><tr><th className="px-4 py-3 font-medium">Month</th><th className="px-4 py-3 text-right font-medium">Sales</th><th className="px-4 py-3 text-right font-medium">Earned</th></tr></thead>
          <tbody className="tabular-nums">{months.map((m) => <tr key={m.month} className="border-t border-gray-100"><td className="px-4 py-3">{monthName(m.month)}</td><td className="px-4 py-3 text-right">{m.sales}</td><td className="px-4 py-3 text-right">{money(m.earnedPence)}</td></tr>)}</tbody>
        </table>
      )}
      <p className="mt-6 text-sm">A sale’s share is owed {WAIT_DAYS} days after it, and a refund takes it back. Renewals don’t count. Please tell your audience that you earn from your code. Anyone with this page’s address can see it, so keep it to yourself.</p>
    </main>
  );
}
