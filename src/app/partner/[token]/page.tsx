import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { priceText } from "@/lib/apps";
import { partnerByToken, statement, WAIT_DAYS } from "@/lib/payments/partners";

export const dynamic = "force-dynamic";

// The address is a secret, so kept out of search results. src/middleware.ts keeps it out of caches and referrers.
export const metadata: Metadata = { title: { absolute: "Your partner page - Inzite" }, robots: { index: false, follow: false } };

const money = (pence: number) => (pence < 0 ? `−${priceText(-pence)}` : pence === 0 ? "£0" : priceText(pence));
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** What a partner's code has sold and earned, with nothing about who bought. */
export default async function PartnerPage({ params }: { params: Promise<{ token: string }> }) {
  const partner = await partnerByToken((await params).token);
  if (!partner) notFound();
  const { sales, waitingPence, owedPence, paidPence, months } = await statement(partner.id);
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-12">
      <h1 className="text-3xl font-bold">{partner.name}</h1>
      <p className="mt-2">Your code is <strong className="font-mono">{partner.code}</strong>{partner.isActive ? "" : ", which is switched off at the moment"}. {partner.discountPercent > 0 && `Buyers get ${partner.discountPercent}% off their first payment. `}You earn {partner.sharePercent}% of that payment before VAT.</p>
      <dl className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([["Sales", sales], [`In their first ${WAIT_DAYS} days`, money(waitingPence)], ["Owed to you", money(owedPence)], ["Paid to you", money(paidPence)]] as const).map(([title, value]) => (
          <div key={title} className="rounded-xl bg-white p-4 text-gray-900 shadow-sm"><dt className="text-xs text-gray-600">{title}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd></div>
        ))}
      </dl>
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
