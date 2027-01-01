"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch, day } from "@/lib/admin-fetch";
import { apps, appUrl, licenceApps } from "@/lib/apps";
import { CopyLink } from "../copy-link";

interface Offer { id: string; app: string; code: string; note: string; isActive: boolean; createdAt: string; usedBy: { email: string; createdAt: string } | null }
const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";

export default function OffersPage() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setOffers(await adminFetch<Offer[]>("/api/admin/offers"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function send(method: "POST" | "PATCH", body: object) {
    setError("");
    try {
      await adminFetch("/api/admin/offers", method, body);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">£1 offers</h1>
        <p className="mt-1 text-sm text-gray-500">A private code for one person. Their first payment is £1 with UK VAT, and it renews at the normal price. Each code works once, and nobody earns a share.</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; void send("POST", Object.fromEntries(new FormData(form))).then(() => form.reset()); }} className="grid items-end gap-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-3">
        <label className="text-sm text-gray-600">Who it is for (only you see this)<input name="note" required maxLength={100} className={input} /></label>
        <label className="text-sm text-gray-600">App<select name="app" className={input}>{licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
        <button className="justify-self-start rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90">Make an offer</button>
      </form>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!offers ? !error && <p className="text-gray-500">Loading…</p> : offers.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">No offers yet.</p>
      ) : offers.map((o) => {
        const [word, colour] = o.usedBy ? ["Used", "bg-gray-200 text-gray-700"] : o.isActive ? ["Ready", "bg-green-100 text-green-700"] : ["Switched off", "bg-gray-200 text-gray-700"];
        return (
          <section key={o.id} className="rounded-xl bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 className="text-lg font-bold text-gray-900">{o.note}</h2>
              <p className="mr-auto text-sm text-gray-500">{apps[o.app]?.name ?? o.app}: <code className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-900">{o.code}</code></p>
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${colour}`}>{word}</span>
            </div>
            <p className="mt-2 text-sm text-gray-500">{o.usedBy ? `Used by ${o.usedBy.email} on ${day(o.usedBy.createdAt)}` : `Made on ${day(o.createdAt)}`}</p>
            {!o.usedBy && (
              <div className="mt-4 flex flex-wrap gap-2">
                {o.isActive && apps[o.app] && <CopyLink url={`${appUrl(apps[o.app])}/buy?code=${o.code}#buy`}>Copy link</CopyLink>}
                <button className={small} onClick={() => send("PATCH", { id: o.id, isActive: !o.isActive })}>{o.isActive ? "Switch off" : "Switch on"}</button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
