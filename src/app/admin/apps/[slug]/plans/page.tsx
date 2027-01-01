"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Plan } from "@/generated/prisma/client";
import { adminFetch } from "@/lib/admin-fetch";

interface Data { app: { name: string }; settings: { selfServeMaxUsers: number; trialDays: number }; plans: Plan[] }

const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent read-only:bg-gray-100";
const button = "rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50";

type Fields = Record<string, string>;
/** Null when left empty. What isn’t a number is sent as typed, for the server to refuse: never as null. */
const number = (value: string, to = (n: number) => n) => (value === "" ? null : Number.isFinite(Number(value)) ? to(Number(value)) : value);
const pence = (pounds: string) => number(pounds, (n) => Math.round(n * 100));
const pounds = (value: number | null | undefined) => (value === null || value === undefined ? "" : value / 100);

/** Sends what is in a form, and says how it went. */
function useSave(send: (fields: Fields) => Promise<unknown>, after: () => Promise<void>) {
  const [message, setMessage] = useState<{ text: string; isProblem: boolean } | null>(null);
  const [isSaving, setSaving] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Fields;
    setSaving(true);
    setMessage(null);
    try {
      await send(fields);
      await after();
      setMessage({ text: "Saved.", isProblem: false });
    } catch (e) {
      setMessage({ text: (e as Error).message, isProblem: true });
    }
    setSaving(false);
  }

  const foot = (label: string) => (
    <div className="mt-4 flex flex-wrap items-center gap-4">
      <button disabled={isSaving} className={button}>{isSaving ? "Saving…" : label}</button>
      {message && <p role={message.isProblem ? "alert" : "status"} className={`text-sm ${message.isProblem ? "text-red-700" : "text-green-700"}`}>{message.text}</p>}
    </div>
  );
  return { save, foot };
}

function Settings({ url, settings, after }: { url: string; settings: Data["settings"]; after: () => Promise<void> }) {
  const { save, foot } = useSave((f) => adminFetch(url, "PUT", { selfServeMaxUsers: Number(f.selfServeMaxUsers), trialDays: Number(f.trialDays) }), after);
  return (
    <form onSubmit={save} className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-gray-900">All plans</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-gray-600">Self-service up to this many users (a plan with more is “Contact us”)<input name="selfServeMaxUsers" type="number" min={0} max={100000} required defaultValue={settings.selfServeMaxUsers} className={input} /></label>
        <label className="text-sm text-gray-600">Free trial for a first subscription, in days (0 for none)<input name="trialDays" type="number" min={0} max={730} required defaultValue={settings.trialDays} className={input} /></label>
      </div>
      {foot("Save")}
    </form>
  );
}

/** Without a plan, the form for a new one. */
function PlanForm({ url, plan, after }: { url: string; plan?: Plan; after: () => Promise<void> }) {
  const [formKey, setFormKey] = useState(0);
  const { save, foot } = useSave(
    (f) =>
      adminFetch(plan ? `${url}/${plan.id}` : url, plan ? "PUT" : "POST", {
        tier: f.tier, name: f.name, includedUsers: number(f.includedUsers), maxUsers: number(f.maxUsers),
        monthlyPence: pence(f.monthly), yearlyPence: pence(f.yearly),
        extraUserMonthlyPence: pence(f.extraMonthly), extraUserYearlyPence: pence(f.extraYearly),
        sortOrder: number(f.sortOrder), isOnSale: f.isOnSale === "on",
      }),
    async () => {
      await after();
      if (!plan) setFormKey((key) => key + 1);
    },
  );
  const money = (name: string, label: string, value: number | null | undefined) => (
    <label className="text-sm text-gray-600">{label}<input name={name} type="number" min={0} max={100000} step={0.01} defaultValue={pounds(value)} placeholder="Not offered" className={input} /></label>
  );
  return (
    <form key={formKey} onSubmit={save} className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-gray-900">{plan ? plan.name : "New plan"}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-gray-600">Tier (the app’s name for it; can’t be changed)<input name="tier" required maxLength={32} pattern="[a-z0-9\-]+" readOnly={!!plan} defaultValue={plan?.tier} className={input} /></label>
        <label className="text-sm text-gray-600">Name<input name="name" required maxLength={60} defaultValue={plan?.name} className={input} /></label>
        <label className="text-sm text-gray-600">Included users<input name="includedUsers" type="number" min={1} max={100000} required defaultValue={plan?.includedUsers ?? 1} className={input} /></label>
        <label className="text-sm text-gray-600">Most users, with extra ones<input name="maxUsers" type="number" min={1} max={100000} defaultValue={plan?.maxUsers ?? ""} placeholder="Unlimited (Contact us)" className={input} /></label>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {money("monthly", "Monthly price before VAT, in pounds", plan?.monthlyPence)}
        {money("yearly", "Yearly price before VAT, in pounds", plan?.yearlyPence)}
        {money("extraMonthly", "Extra user each month, in pounds", plan?.extraUserMonthlyPence)}
        {money("extraYearly", "Extra user each year, in pounds", plan?.extraUserYearlyPence)}
      </div>
      <p className="mt-2 text-xs text-gray-500">A changed price is for new subscriptions only. Those that people have already keep their price.</p>
      <div className="mt-4 flex flex-wrap items-end gap-6">
        <label className="text-sm text-gray-600">Order (a higher one is an upgrade)<input name="sortOrder" type="number" min={0} max={1000} required defaultValue={plan?.sortOrder ?? 0} className={input} /></label>
        <label className="flex items-center gap-2 py-2 text-sm text-gray-700"><input name="isOnSale" type="checkbox" defaultChecked={plan?.isOnSale} /> On sale</label>
      </div>
      {foot(plan ? "Save" : "Add plan")}
    </form>
  );
}

export default function PlansPage() {
  const { slug } = useParams<{ slug: string }>();
  const url = `/api/admin/apps/${encodeURIComponent(slug)}/plans`;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => setData(await adminFetch<Data>(url)), [url]);
  useEffect(() => {
    const wait = setTimeout(() => load().catch((e: Error) => setError(e.message)), 0);
    return () => clearTimeout(wait);
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/apps" className="text-sm text-accent-dark underline underline-offset-2">Apps</Link>
        <h1 className="text-2xl font-bold text-gray-900">{data ? `${data.app.name} plans` : "Plans"}</h1>
        <p className="mt-1 text-sm text-gray-500">A change to a plan’s included or most users applies to every current subscription on it at once, and the app is told.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="text-gray-500">Loading…</p>}
      {data && (
        <>
          <Settings url={url} settings={data.settings} after={load} />
          {data.plans.map((plan) => <PlanForm key={plan.id} url={url} plan={plan} after={load} />)}
          <PlanForm url={url} after={load} />
        </>
      )}
    </div>
  );
}
