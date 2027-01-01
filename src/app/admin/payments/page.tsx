"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apps, priceText } from "@/lib/apps";
import { KeyLinkCard, type NewLink } from "@/components/key-link-card";
import { adminFetch, day } from "@/lib/admin-fetch";
import type { PaymentRow, Totals } from "@/lib/payments/admin";

// Dates arrive from the API as text
type Licence = Omit<NonNullable<PaymentRow["licence"]>, "keyEmailedAt"> & { keyEmailedAt: string | null };
type Row = Omit<PaymentRow, "createdAt" | "licence"> & { createdAt: string; licence: Licence | null };
interface List { rows: Row[]; count: number; totals: Totals[] }

const PER_PAGE = 50;
const select = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const statuses: Record<string, [string, string]> = {
  paid: ["Paid", "bg-green-100 text-green-700"],
  partly_refunded: ["Partly refunded", "bg-amber-100 text-amber-800"],
  refunded: ["Refunded", "bg-red-100 text-red-700"],
};
const money = (pence: number) => priceText(pence)!;
const appName = (slug: string) => apps[slug]?.name ?? slug;

function keyEmail(licence: Licence | null) {
  if (!licence) return "—";
  if (licence.keyEmailedAt) return `Sent ${day(licence.keyEmailedAt)}`;
  return licence.keyEmailError ? `Failed: ${licence.keyEmailError}` : "Not sent";
}

export default function PaymentsPage() {
  const [list, setList] = useState<List | null>(null);
  const [app, setApp] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [newLink, setNewLink] = useState<NewLink | null>(null);
  const load = useCallback(async () => {
    try {
      setList(await adminFetch<List>(`/api/admin/payments?${new URLSearchParams({ app, status, page: String(page) })}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [app, status, page]);

  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function act(p: Row, action: "refund" | "send-key", question: string) {
    if (!window.confirm(question)) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const made = await adminFetch<Partial<NewLink>>(`/api/admin/payments/${p.id}`, "POST", { action });
      if (made.link) setNewLink({ link: made.link, emailed: !!made.emailed, email: p.licence?.email ?? p.email });
      else setNotice("Refund sent to Stripe. The table updates when Stripe confirms it.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pages = list ? Math.max(1, Math.ceil(list.count / PER_PAGE)) : 1;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
      {newLink && <KeyLinkCard key={newLink.link} {...newLink} onDone={() => setNewLink(null)} />}

      {list?.totals.map((t) => (
        <dl key={`${t.app} ${t.period}`} className="grid grid-cols-3 gap-x-6 gap-y-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-4">
          <div className="col-span-3 self-center text-lg font-bold text-gray-900 sm:col-span-1">
            {appName(t.app)}<span className="block text-sm font-normal text-gray-500">{t.period === "month" ? "This month" : "All time"}</span>
          </div>
          {([["Gross", t.grossPence], ["VAT", t.vatPence], ["Net of VAT and refunds", t.netPence]] as const).map(([title, pence]) => (
            <div key={title}><dt className="text-xs text-gray-500">{title}</dt><dd className="text-2xl font-semibold tabular-nums text-gray-900">{money(pence)}</dd></div>
          ))}
        </dl>
      ))}

      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700">{notice}</p>}

      <div className="flex flex-wrap gap-3">
        <select aria-label="App" value={app} onChange={(e) => { setApp(e.target.value); setPage(1); }} className={select}>
          <option value="">Every app</option>
          {Object.values(apps).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={select}>
          <option value="">Every status</option>
          {Object.entries(statuses).map(([value, [word]]) => <option key={value} value={value}>{word}</option>)}
        </select>
      </div>

      {!list ? <p className="text-gray-500">Loading…</p> : list.rows.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">{app || status ? "Nothing matches." : "No payments yet."}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-left text-sm text-gray-700">
            <thead className="border-b border-gray-100 text-xs text-gray-500">
              <tr>
                {["Date", "App", "Email", "Amount", "VAT", "Country", "Kind", "Status", "Licence or plan", "Key email", "Actions"].map((title) => <th key={title} scope="col" className="px-3 py-3 font-medium">{title}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {list.rows.map((p) => {
                const [word, colour] = statuses[p.status] ?? [p.status, "bg-gray-200 text-gray-700"];
                const { licence, planSubscription: plan } = p;
                return (
                  <tr key={p.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-3">{day(p.createdAt)}</td>
                    <td className="px-3 py-3">{appName(p.app)}</td>
                    <td className="px-3 py-3 font-medium text-gray-900">
                      {p.email}
                      {licence && licence.email !== p.email && <span className="block text-xs font-normal text-gray-500">Licence: {licence.email}</span>}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {money(p.amountPence)}
                      {p.refundedPence > 0 && <span className="block whitespace-nowrap text-xs text-gray-500">{money(p.refundedPence)} refunded</span>}
                    </td>
                    <td className="px-3 py-3 tabular-nums">{money(p.taxPence)}</td>
                    <td className="px-3 py-3">{p.country || "—"}</td>
                    <td className="px-3 py-3">{p.kind === "new" ? "New" : p.kind === "change" ? "Change" : "Renewal"}</td>
                    <td className="px-3 py-3"><span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${colour}`}>{word}</span></td>
                    <td className="px-3 py-3 tabular-nums">
                      {licence ? <Link href="/admin/licences" className="underline">…{licence.keyEnd}</Link> : plan ? <Link href="/admin/subscriptions" className="underline">{plan.tier}, {plan.interval === "year" ? "yearly" : "monthly"}</Link> : "—"}
                      {plan && <span className="block text-xs text-gray-500">{plan.account}</span>}
                    </td>
                    <td className="px-3 py-3">{keyEmail(p.licence)}</td>
                    <td className="px-3 py-3">
                      <div className="flex gap-2 whitespace-nowrap">
                        {p.status !== "refunded" && p.amountPence > 0 && p.stripeUrl && (
                          <button disabled={busy} className={`${small} text-red-700`} onClick={() => act(p, "refund", `Refund ${money(p.amountPence - p.refundedPence)} to ${p.email}? ${plan ? "The plan goes on until you cancel it under Subscriptions." : "The licence stops working."}`)}>Refund</button>
                        )}
                        {licence && <button disabled={busy} className={small} onClick={() => act(p, "send-key", `Make a new key for ${licence.email}? The old key stops working.`)}>Send key again</button>}
                        {p.stripeUrl && <a href={p.stripeUrl} target="_blank" rel="noopener noreferrer" className={small}>Open in Stripe</a>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {list && (pages > 1 || page > 1) && (
        <div className="flex items-center gap-3 text-sm text-gray-600">
          <button className={small} disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
          <span>Page {page} of {pages}</span>
          <button className={small} disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
    </div>
  );
}
