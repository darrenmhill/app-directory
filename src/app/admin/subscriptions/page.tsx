"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { apps, planApps } from "@/lib/apps";
import { adminFetch, day } from "@/lib/admin-fetch";
import type { SubscriptionAction, SubscriptionRow } from "@/lib/plans/admin";

// Dates arrive from the API as text
type Row = Omit<SubscriptionRow, "currentPeriodEnd" | "pendingFrom"> & { currentPeriodEnd: string; pendingFrom: string | null };
interface List { rows: Row[]; count: number }

const PER_PAGE = 50;
const select = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const statuses: Record<string, [string, string]> = {
  trialing: ["Trial", "bg-blue-100 text-blue-700"],
  active: ["Active", "bg-green-100 text-green-700"],
  cancelling: ["Cancelling", "bg-amber-100 text-amber-800"],
  past_due: ["Payment failing", "bg-red-100 text-red-700"],
  ended: ["Ended", "bg-gray-200 text-gray-700"],
};
const every = (interval: string) => (interval === "year" ? "Yearly" : "Monthly");

function renews(s: Row) {
  if (s.status === "ended") return "—";
  return `${s.status === "cancelling" ? "Ends" : s.status === "past_due" ? "Due" : "Renews"} ${day(s.currentPeriodEnd)}`;
}

function pending(s: Row) {
  if (!s.pendingFrom) return "—";
  const parts = [s.pendingTier, s.pendingInterval && every(s.pendingInterval).toLowerCase(), s.pendingExtraSeats !== null && `${s.pendingExtraSeats} extra`];
  return `${parts.filter(Boolean).join(", ")} from ${day(s.pendingFrom)}`;
}

export default function SubscriptionsPage() {
  const [list, setList] = useState<List | null>(null);
  const [app, setApp] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setList(await adminFetch<List>(`/api/admin/subscriptions?${new URLSearchParams({ app, page: String(page) })}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [app, page]);

  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function act(s: Row, action: SubscriptionAction, done: string, question?: string) {
    if (question && !window.confirm(question)) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await adminFetch(`/api/admin/subscriptions/${s.id}`, "POST", { action });
      setNotice(done);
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
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Subscriptions</h1>
        <p className="mt-1 text-sm text-gray-500">“Cancel at period end” first drops any change that is waiting, such as a move to another tier: the subscription then ends as it is now.</p>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700">{notice}</p>}

      <div className="flex flex-wrap gap-3">
        <select aria-label="App" value={app} onChange={(e) => { setApp(e.target.value); setPage(1); }} className={select}>
          <option value="">Every app</option>
          {planApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </select>
      </div>

      {!list ? <p className="text-gray-500">Loading…</p> : list.rows.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">{app ? "Nothing matches." : "No subscriptions yet."}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-left text-sm text-gray-700">
            <thead className="border-b border-gray-100 text-xs text-gray-500">
              <tr>
                {["App", "Organisation", "Email", "Tier", "Interval", "Seats", "Status", "Renews", "Pending change", "Unsent notices"].map((title) => <th key={title} scope="col" className="px-3 py-3 font-medium">{title}</th>)}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((s) => {
                const [word, colour] = statuses[s.status] ?? [s.status, "bg-gray-200 text-gray-700"];
                return (
                  <Fragment key={s.id}>
                  <tr className="border-t border-gray-100 align-top">
                    <td className="px-3 py-3">{apps[s.app]?.name ?? s.app}</td>
                    <td className="px-3 py-3 font-medium text-gray-900">
                      {s.account}
                      {s.duplicateOf && <span className="block text-xs font-normal text-gray-500">Second subscription, cancelled</span>}
                    </td>
                    <td className="px-3 py-3">{s.email}</td>
                    <td className="px-3 py-3">{s.tier}</td>
                    <td className="px-3 py-3">{every(s.interval)}</td>
                    <td className="px-3 py-3 tabular-nums">{s.seats ?? "—"}</td>
                    <td className="px-3 py-3"><span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${colour}`}>{word}</span></td>
                    <td className="whitespace-nowrap px-3 py-3">{renews(s)}</td>
                    <td className="px-3 py-3">{pending(s)}</td>
                    <td className="px-3 py-3 tabular-nums">{s.unsent}</td>
                  </tr>
                  <tr>
                    <td colSpan={10} className="px-3 pb-4">
                      <div className="flex flex-wrap gap-2">
                        {(s.status === "trialing" || s.status === "active" || s.status === "past_due") && (
                          <button disabled={busy} className={small} onClick={() => act(s, "cancel-at-period-end", "Sent to Stripe. The table updates when Stripe confirms it.", `Cancel ${s.email}’s subscription on ${day(s.currentPeriodEnd)}?${s.pendingFrom ? " The change that is waiting is dropped." : ""}`)}>Cancel at period end</button>
                        )}
                        {s.status !== "ended" && (
                          <button disabled={busy} className={`${small} text-red-700`} onClick={() => act(s, "cancel-now", "Sent to Stripe. The table updates when Stripe confirms it.", `Cancel ${s.email}’s subscription now? It stops today and nothing is refunded.`)}>Cancel now</button>
                        )}
                        <button disabled={busy} className={small} onClick={() => act(s, "send-state", "The state is queued to be sent to the app.")}>Send state again</button>
                        <a href={s.stripeUrl} target="_blank" rel="noopener noreferrer" className={small}>Open in Stripe</a>
                      </div>
                    </td>
                  </tr>
                  </Fragment>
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
