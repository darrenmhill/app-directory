"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch } from "@/lib/admin-fetch";
import { apps, appUrl, licenceApps, priceText } from "@/lib/apps";
import { DISCOUNTS } from "@/lib/payments/partner-terms";

interface Partner { id: string; app: string; name: string; code: string; discountPercent: number; sharePercent: number; isActive: boolean; pageToken: string; sales: number; waitingPence: number; owedPence: number; paidPence: number; stripePayeeId: string | null; isPayeeReady: boolean }

const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const main = "rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90";
const money = (pence: number) => (pence < 0 ? `−${priceText(-pence)}` : pence === 0 ? "£0" : priceText(pence));

function CopyLink({ url, children }: { url: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className={small} onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => window.prompt("Copy this link", url))}>{copied ? "Copied" : children}</button>;
}

/** The fields that a new partner and a change share. */
function Terms({ partner }: { partner?: Partner }) {
  return (
    <>
      <label className="text-sm text-gray-600">Partner name<input name="name" required maxLength={100} defaultValue={partner?.name} className={input} /></label>
      {!partner && <label className="text-sm text-gray-600">App<select name="app" className={input}>{licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>}
      {!partner && <label className="text-sm text-gray-600">Code that buyers use<input name="code" required pattern="\s*[A-Za-z0-9\-]{3,30}\s*" title="3 to 30 letters, numbers or hyphens" placeholder="PODCAST10" autoCapitalize="characters" className={`${input} uppercase placeholder:text-gray-400`} /></label>}
      <label className="text-sm text-gray-600">Off the buyer’s first payment<select name="discountPercent" defaultValue={partner?.discountPercent ?? 10} className={input}>{DISCOUNTS.map((d) => <option key={d} value={d}>{d ? `${d}%` : "Nothing"}</option>)}</select></label>
      <label className="text-sm text-gray-600">Partner’s share, in % before VAT<input name="sharePercent" type="number" min={1} max={80} required defaultValue={partner?.sharePercent ?? 20} className={input} /></label>
    </>
  );
}
const read = (form: HTMLFormElement) => {
  const f = Object.fromEntries(new FormData(form)) as Record<string, string>;
  return { app: f.app, name: f.name, code: f.code, discountPercent: Number(f.discountPercent), sharePercent: Number(f.sharePercent) };
};

export default function PartnersPage() {
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setPartners(await adminFetch<Partner[]>("/api/admin/partners"));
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
      await adminFetch("/api/admin/partners", method, body);
      setAdding(false);
      setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  }
  const edit = (p: Partner, changes: object) => send("PATCH", { action: "edit", id: p.id, name: p.name, discountPercent: p.discountPercent, sharePercent: p.sharePercent, isActive: p.isActive, ...changes });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold text-gray-900">Partners</h1>
          <p className="mt-1 text-sm text-gray-500">Each code works for one app. A partner earns a share of each buyer’s first payment, before VAT. It is owed 30 days after the sale, and a refund takes it back.</p>
        </div>
        <button onClick={() => setAdding(!isAdding)} className={main}>{isAdding ? "Cancel" : "New partner"}</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {isAdding && (
        <form onSubmit={(e) => { e.preventDefault(); void send("POST", read(e.currentTarget)); }} className="grid gap-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
          <Terms />
          <button className={`justify-self-start ${main}`}>Add partner</button>
        </form>
      )}

      {!partners ? !error && <p className="text-gray-500">Loading…</p> : partners.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">No partners yet.</p>
      ) : partners.map((p) => (
        <section key={p.id} className="rounded-xl bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="text-lg font-bold text-gray-900">{p.name}</h2>
            <p className="text-sm text-gray-500">Code for {apps[p.app]?.name ?? p.app}: <code className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-900">{p.code}</code></p>
            <p className="mr-auto text-sm text-gray-500">{p.discountPercent ? `${p.discountPercent}% off for the buyer` : "No discount"}, {p.sharePercent}% for the partner</p>
            {!p.isActive && <span className="rounded-full bg-gray-200 px-3 py-1 text-xs font-medium text-gray-700">Switched off</span>}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {([["Sales", p.sales], ["In their first 30 days", money(p.waitingPence)], ["Owed now", money(p.owedPence)], ["Paid so far", money(p.paidPence)]] as const).map(([title, value]) => (
              <div key={title}><dt className="text-xs text-gray-500">{title}</dt><dd className="text-xl font-semibold tabular-nums text-gray-900">{value}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-gray-600">{p.isPayeeReady ? "Bank details are with Stripe." : p.stripePayeeId ? "Started giving Stripe bank details, not finished when last seen." : "No bank details yet. They add them on their own page."} {p.stripePayeeId && <a href="https://dashboard.stripe.com/global-payouts/recipients" target="_blank" rel="noreferrer" className="text-accent-dark underline underline-offset-2">Pay from Stripe</a>}</p>
          {editing === p.id && (
            <form onSubmit={(e) => { e.preventDefault(); void edit(p, read(e.currentTarget)); }} className="mt-4 grid gap-4 border-t border-gray-100 pt-4 sm:grid-cols-3">
              <Terms partner={p} />
              <p className="text-sm text-gray-500 sm:col-span-2">New terms count for new sales only.</p>
              <button className={`justify-self-start ${main}`}>Save</button>
            </form>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {p.owedPence > 0 && <button className={small} onClick={() => window.confirm(`Have you paid ${p.name} ${money(p.owedPence)}? This only notes it. It sends no money.`) && send("PATCH", { action: "paid", id: p.id, pence: p.owedPence })}>Mark {money(p.owedPence)} as paid</button>}
            {apps[p.app] && <CopyLink url={`${appUrl(apps[p.app])}/buy?code=${p.code}`}>{`Copy ${apps[p.app].name} link`}</CopyLink>}
            <CopyLink url={`${new URL(appUrl(licenceApps()[0])).origin}/partner/${p.pageToken}`}>Copy link to their own page</CopyLink>
            <button className={small} onClick={() => setEditing(editing === p.id ? null : p.id)}>{editing === p.id ? "Cancel" : "Change terms"}</button>
            {p.stripePayeeId && <button className={small} onClick={() => window.confirm(`Let ${p.name} enter new bank details? Anyone with the address of their page can then do so. Until that is done, don’t pay them.`) && send("PATCH", { action: "reset-payouts", id: p.id })}>Let them change bank details</button>}
            <button className={small} onClick={() => edit(p, { isActive: !p.isActive })}>{p.isActive ? "Switch code off" : "Switch code on"}</button>
          </div>
        </section>
      ))}
    </div>
  );
}
