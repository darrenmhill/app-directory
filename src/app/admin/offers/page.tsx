"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch, day } from "@/lib/admin-fetch";
import { apps, appUrl, licenceApps } from "@/lib/apps";
import { FIRST_PAYMENTS, MOST_USES } from "@/lib/payments/partner-terms";
import { CopyLink } from "../copy-link";

interface Offer { id: string; app: string; code: string; note: string; isActive: boolean; createdAt: string; firstPence: number; maxUses: number; lastDay: string | null; renews: boolean; isOver: boolean; uses: { email: string; createdAt: string }[] }
const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";
const main = "justify-self-start rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90";
const label = "text-sm text-gray-600";
const price = (pounds: number) => (pounds ? `£${pounds}` : "Free");
const shownUses = 5;

/** What a new offer and a change share. */
function Limits({ offer }: { offer?: Offer }) {
  return (
    <>
      <label className={label}>How many people can use it<input name="maxUses" type="number" min={1} max={MOST_USES} required defaultValue={offer?.maxUses ?? 1} className={input} /></label>
      <label className={label}>Last day (empty for no end)<input name="lastDay" type="date" defaultValue={offer?.lastDay ?? ""} className={input} /></label>
    </>
  );
}
const read = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>;
const limits = (f: Record<string, string>) => ({ maxUses: Number(f.maxUses), lastDay: f.lastDay || null });

export default function OffersPage() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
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

  /** Whether it worked. */
  async function send(method: "POST" | "PATCH", body: object) {
    setError("");
    try {
      await adminFetch("/api/admin/offers", method, body);
      setEditing(null);
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  async function add(form: HTMLFormElement) {
    const f = read(form);
    if (await send("POST", { app: f.app, note: f.note, code: f.code.trim() || undefined, pounds: Number(f.pounds), renews: f.renews === "yes", ...limits(f) })) form.reset();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Offers</h1>
        <p className="mt-1 text-sm text-gray-500">A cheaper or free first payment, by a code. Nobody earns a share. For more than one person, the same person could use it twice.</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void add(e.currentTarget); }} className="grid items-end gap-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>Name (only you see this)<input name="note" required maxLength={100} className={input} /></label>
        <label className={label}>App<select name="app" className={input}>{licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
        <label className={label}>First payment, with UK VAT<select name="pounds" defaultValue={1} className={input}>{FIRST_PAYMENTS.map((p) => <option key={p.pounds} value={p.pounds}>{price(p.pounds)}</option>)}</select></label>
        <label className={label}>After that<select name="renews" className={input}><option value="yes">Renews at the normal price</option><option value="no">Ends, nothing more to pay</option></select></label>
        <Limits />
        <label className={label}>Code (empty to make one up)<input name="code" pattern="\s*[A-Za-z0-9\-]{3,30}\s*" title="3 to 30 letters, numbers or hyphens" autoCapitalize="characters" autoComplete="off" className={`${input} uppercase`} /></label>
        <button className={main}>Make an offer</button>
      </form>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!offers ? !error && <p className="text-gray-500">Loading…</p> : offers.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">No offers yet.</p>
      ) : offers.map((o) => {
        const isUsed = o.uses.length >= o.maxUses, isReady = !isUsed && o.isActive && !o.isOver;
        const pounds = FIRST_PAYMENTS.find((p) => p.pence === o.firstPence)?.pounds ?? 0;
        return (
          <section key={o.id} className="rounded-xl bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 className="text-lg font-bold text-gray-900">{o.note}</h2>
              <p className="mr-auto text-sm text-gray-500">{apps[o.app]?.name ?? o.app}: <code className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-900">{o.code}</code></p>
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${isReady ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-700"}`}>{isUsed ? "All used" : !o.isActive ? "Switched off" : o.isOver ? "Ended" : "Ready"}</span>
            </div>
            <p className="mt-2 text-sm text-gray-700">{price(pounds)} first, then {o.renews ? "the normal price" : "it ends"}. Used {o.uses.length} of {o.maxUses}.{o.lastDay && ` Last day ${day(o.lastDay)}.`}</p>
            <p className="mt-1 text-sm text-gray-500">Made on {day(o.createdAt)}</p>
            {o.uses.length > 0 && (
              <ul className="mt-2 text-sm text-gray-500">
                {o.uses.slice(0, shownUses).map((u, i) => <li key={i}>{u.email}, {day(u.createdAt)}</li>)}
                {o.uses.length > shownUses && <li>and {o.uses.length - shownUses} more</li>}
              </ul>
            )}
            {editing === o.id && (
              <form onSubmit={(e) => { e.preventDefault(); void send("PATCH", { id: o.id, ...limits(read(e.currentTarget)) }); }} className="mt-4 grid items-end gap-4 border-t border-gray-100 pt-4 sm:grid-cols-3">
                <Limits offer={o} />
                <button className={main}>Save</button>
              </form>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {isReady && apps[o.app] && <CopyLink url={`${appUrl(apps[o.app])}/buy?code=${o.code}#buy`}>Copy link</CopyLink>}
              <button className={small} onClick={() => setEditing(editing === o.id ? null : o.id)}>{editing === o.id ? "Cancel" : "Change limits"}</button>
              <button className={small} onClick={() => send("PATCH", { id: o.id, isActive: !o.isActive })}>{o.isActive ? "Switch off" : "Switch on"}</button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
