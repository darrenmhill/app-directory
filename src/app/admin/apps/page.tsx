"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { appUrl, length, planApps, priceText, type AppInfo, type RenewalPrice } from "@/lib/apps";
import { adminFetch } from "@/lib/admin-fetch";

const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";

const renewals: Record<RenewalPrice, [string, string]> = {
  bought: ["The price they bought at", "A change of price is only for new buyers."],
  current: ["The current price", "Everyone pays the price at the time. A higher one is charged only after an email at least 30 days before, so your email must be working."],
  lower: ["Whichever is lower", "If you lower the price they pay less, and if you raise it they keep theirs."],
};
interface Effect { up: number; down: number }
const licences = (n: number) => `${n} ${n === 1 ? "licence" : "licences"}`;

function AppCard({ app }: { app: AppInfo }) {
  const [saved, setSaved] = useState(app);
  const [message, setMessage] = useState<{ text: string; isProblem: boolean } | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [renewal, setRenewal] = useState<RenewalPrice>(app.renewalPrice ?? "bought");
  const [effect, setEffect] = useState<Effect | null>(null);

  async function save(form: HTMLFormElement, isConfirmed: boolean) {
    const f = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const terms = { pricePence: f.price === "" ? null : Math.round(Number(f.price) * 100), trialDays: Number(f.trialDays), licenceDays: Number(f.licenceDays), maxDevices: Number(f.maxDevices), renewalPrice: renewal };
    setSaving(true);
    setMessage(null);
    setEffect(null);
    try {
      const answer = await adminFetch<{ longerTrials: number | null } | { confirm: Effect }>("/api/admin/apps", "PUT", { app: app.slug, ...terms, alsoRunningTrials: f.alsoRunningTrials === "on", isConfirmed });
      if ("confirm" in answer) {
        setEffect(answer.confirm);
        setSaving(false);
        return;
      }
      const n = answer.longerTrials;
      setSaved({ ...saved, ...terms });
      // Chosen each time, never left on.
      (form.elements.namedItem("alsoRunningTrials") as HTMLInputElement).checked = false;
      const longer = n === null ? "" : n === 0 ? " No running trial needed extra days." : ` ${n} running ${n === 1 ? "trial is" : "trials are"} longer too.`;
      setMessage({ text: `Saved. The app’s page shows it now.${longer}`, isProblem: false });
    } catch (e) {
      setMessage({ text: (e as Error).message, isProblem: true });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget, false); }} onChange={() => setEffect(null)} className="rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-lg font-bold text-gray-900">{app.name}</h2>
        <p className="mr-auto text-sm text-gray-500">{priceText(saved.pricePence) ?? "No price yet"} for {length(saved.licenceDays)}, free for {length(saved.trialDays)} first</p>
        <a href={appUrl(app)} className="text-sm text-accent-dark underline underline-offset-2">Open its page</a>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-gray-600">Price before VAT, in pounds<input name="price" type="number" min={0} max={10000} step={0.01} defaultValue={app.pricePence === null ? "" : app.pricePence / 100} placeholder="Not decided" className={input} /></label>
        <label className="text-sm text-gray-600">A licence lasts, in days<input name="licenceDays" type="number" min={1} max={3660} required defaultValue={app.licenceDays} className={input} /></label>
        <label className="text-sm text-gray-600">Free trial, in days<input name="trialDays" type="number" min={1} max={365} required defaultValue={app.trialDays} className={input} /></label>
        <label className="text-sm text-gray-600">Computers for each licence<input name="maxDevices" type="number" min={1} max={50} required defaultValue={app.maxDevices} className={input} /></label>
      </div>
      <label className="mt-4 block text-sm text-gray-600 sm:max-w-md">Renewals cost
        <select name="renewalPrice" value={renewal} onChange={(e) => setRenewal(e.target.value as RenewalPrice)} className={input}>
          {Object.entries(renewals).map(([value, [title]]) => <option key={value} value={value}>{title}</option>)}
        </select>
        <span className="mt-1 block text-xs text-gray-500">{renewals[renewal][1]} The buy page and the terms say so too.</span>
      </label>
      <label className="mt-4 flex items-start gap-2 text-sm text-gray-600">
        <input name="alsoRunningTrials" type="checkbox" className="mt-0.5 h-4 w-4 accent-accent-dark" />
        <span>Also give the extra days to trials already running<span className="block text-xs text-gray-500">Only makes them longer. Trials that are over stay over.</span></span>
      </label>
      {effect && (
        <div role="alert" className="mt-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
          <p>{effect.up + effect.down === 0 ? "No licence that people have now would change price." : [effect.up && `${licences(effect.up)} would renew for more, each after an email at least 30 days before.`, effect.down && `${licences(effect.down)} would renew for less.`].filter(Boolean).join(" ")} Save it?</p>
          <div className="mt-3 flex gap-3">
            <button type="button" onClick={(e) => void save(e.currentTarget.form!, true)} className="rounded-lg bg-accent-dark px-4 py-2 font-medium text-white hover:opacity-90">Yes, save</button>
            <button type="button" onClick={() => setEffect(null)} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-gray-700">Go back</button>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button disabled={isSaving} className="rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">{isSaving ? "Saving…" : "Save"}</button>
        {message && <p role={message.isProblem ? "alert" : "status"} className={`text-sm ${message.isProblem ? "text-red-700" : "text-green-700"}`}>{message.text}</p>}
      </div>
    </form>
  );
}

export default function AppsPage() {
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminFetch<AppInfo[]>("/api/admin/apps").then(setApps, (e: Error) => setError(e.message));
  }, []);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Apps</h1>
        <p className="mt-1 text-sm text-gray-500">Each app has its own price and terms. A change counts for new trials and licences. Those that people have already stay as they are, unless you tick the box for running trials or choose another renewal price.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!apps && !error && <p className="text-gray-500">Loading…</p>}
      {apps?.map((app) => <AppCard key={app.slug} app={app} />)}
      {planApps().map((app) => (
        <div key={app.slug} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-xl bg-white p-5 shadow-sm">
          <h2 className="mr-auto text-lg font-bold text-gray-900">{app.name}</h2>
          <Link href={`/admin/apps/${app.slug}/plans`} className="text-sm text-accent-dark underline underline-offset-2">Plans and prices</Link>
        </div>
      ))}
    </div>
  );
}
