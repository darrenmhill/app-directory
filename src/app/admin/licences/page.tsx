"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apps, licenceApps, priceText } from "@/lib/apps";
import { adminFetch, day } from "@/lib/admin-fetch";
import { KeyLinkCard, type NewLink } from "@/components/key-link-card";

interface Activation { id: string; device: string; appVersion: string; firstSeen: string; lastSeen: string }
interface Licence { id: string; app: string; keyEnd: string; email: string; name: string; expiresAt: string; maxDevices: number; isRevoked: boolean; getsBetas: boolean; reference: string | null; stripeSubscriptionId: string | null; renewal: string | null; renewsAt: string | null; nextPrice: { pence: number; needsEmail: boolean } | null; priceError: string; note: string; createdAt: string; activations: Activation[]; _count: { moves: number } }
interface Overview { slug: string; name: string; licences: number; ending: number; trials: number; newTrials: number; open: number }

const input = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

function status(l: Licence, now: number): [string, string] {
  if (l.isRevoked) return ["Revoked", "bg-red-100 text-red-700"];
  const left = new Date(l.expiresAt).getTime() - now;
  if (left <= 0) return ["Ended", "bg-gray-200 text-gray-700"];
  return left < 30 * 86400_000 ? ["Ending soon", "bg-amber-100 text-amber-800"] : ["Active", "bg-green-100 text-green-700"];
}

function renewalText(l: Licence): string {
  switch (l.renewal) {
    case "active": return `Renews${l.renewsAt ? ` ${day(l.renewsAt)}` : ""}${l.nextPrice ? ` at ${priceText(l.nextPrice.pence)} before VAT${l.nextPrice.needsEmail ? ", once emailed" : ""}` : ""}`;
    case "cancelling": return `Cancelled, ends ${day(l.expiresAt)}`;
    case "past_due": return "Payment failing";
    case "ended": return "Ended";
    default: return "Manual";
  }
}

export default function LicencesPage() {
  const [licences, setLicences] = useState<Licence[] | null>(null);
  const [overview, setOverview] = useState<Overview[]>([]);
  const [app, setApp] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<{ key: string; email: string } | null>(null);
  const [newLink, setNewLink] = useState<NewLink | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const [list, sums] = await Promise.all([
        adminFetch<Licence[]>(`/api/admin/licences?${new URLSearchParams({ app, search })}`),
        adminFetch<Overview[]>("/api/admin/overview"),
      ]);
      setLicences(list);
      setOverview(sums);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [app, search]);

  useEffect(() => {
    const wait = setTimeout(load, 200);
    return () => clearTimeout(wait);
  }, [load]);

  async function act(l: Licence, body: object, question?: string, done = "") {
    if (question && !window.confirm(question)) return;
    setError("");
    setNotice("");
    try {
      // Only "New key" gives a link
      const made = await adminFetch<Partial<NewLink>>(`/api/admin/licences/${l.id}`, "PATCH", body);
      if (made.link) setNewLink(made as NewLink);
      else setNotice(done);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setError("");
    try {
      const { key } = await adminFetch<{ key: string }>("/api/admin/licences", "POST", { app: f.app, email: f.email, name: f.name, note: f.note, days: Number(f.days), maxDevices: Number(f.maxDevices) });
      setFresh({ key, email: f.email });
      setAdding(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold text-gray-900">Licences</h1>
        <button onClick={() => setAdding(!isAdding)} className="rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90">{isAdding ? "Cancel" : "New licence"}</button>
      </div>

      {overview.map((o) => (
        <dl key={o.slug} className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-3 lg:grid-cols-6">
          <div className="col-span-2 self-center text-lg font-bold text-gray-900 sm:col-span-3 lg:col-span-1">{o.name}</div>
          {([["Active licences", o.licences], ["End within 30 days", o.ending], ["Trials running", o.trials, `/admin/users?app=${o.slug}&show=running`], ["Trials, last 30 days", o.newTrials, `/admin/users?app=${o.slug}&show=trials`], ["Open messages", o.open]] as [string, number, string?][]).map(([title, n, href]) => (
            <div key={title}><dt className="text-xs text-gray-500">{title}</dt><dd className="text-2xl font-semibold tabular-nums text-gray-900">{href ? <Link href={href} title="See them, with their dates" className="text-accent-dark underline decoration-1 underline-offset-4 hover:opacity-80">{n}</Link> : n}</dd></div>
          ))}
        </dl>
      ))}

      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700">{notice}</p>}

      {newLink && <KeyLinkCard key={newLink.link} {...newLink} onDone={() => setNewLink(null)} />}

      {fresh && (
        <div role="status" className="rounded-xl border border-accent bg-white p-5 shadow-sm">
          <p className="text-sm text-gray-600">The key for {fresh.email}. Send it to them now: only its last five letters are kept, so it can’t be shown again.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="select-all rounded-lg bg-gray-100 px-3 py-2 text-base font-semibold text-gray-900 sm:text-lg">{fresh.key}</code>
            <button className={small} onClick={() => navigator.clipboard.writeText(fresh.key)}>Copy</button>
            <button className={small} onClick={() => setFresh(null)}>Done</button>
          </div>
        </div>
      )}

      {isAdding && (
        <form onSubmit={add} className="grid gap-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm text-gray-600">App<select name="app" className={input}>{licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
          <label className="text-sm text-gray-600">Email<input name="email" type="email" required className={input} /></label>
          <label className="text-sm text-gray-600">Name<input name="name" maxLength={120} className={input} /></label>
          <label className="text-sm text-gray-600">Days<input name="days" type="number" min={1} max={3660} defaultValue={365} required className={input} /></label>
          <label className="text-sm text-gray-600">Computers<input name="maxDevices" type="number" min={1} max={50} defaultValue={2} required className={input} /></label>
          <label className="text-sm text-gray-600">Note<input name="note" maxLength={2000} className={input} /></label>
          <button className="justify-self-start rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90">Make licence</button>
        </form>
      )}

      <div className="flex flex-wrap gap-3">
        <input aria-label="Search licences" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by email, name or end of key" className={`${input} max-w-sm`} />
        <select aria-label="App" value={app} onChange={(e) => setApp(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
          <option value="">Every app</option>
          {licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </select>
      </div>

      {!licences ? <p className="text-gray-500">Loading…</p> : licences.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">{search || app ? "Nothing matches." : "No licences yet."}</p>
      ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl bg-white shadow-sm">
          {licences.map((l) => {
            const [word, colour] = status(l, now), isOpen = open === l.id;
            return (
              <li key={l.id}>
                <button aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : l.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 text-left hover:bg-gray-50">
                  <span className="min-w-0 flex-1 basis-56"><span className="block truncate font-medium text-gray-900">{l.email}</span><span className="block truncate text-sm text-gray-500">{[l.name, apps[l.app]?.name ?? l.app].filter(Boolean).join(" · ")}</span></span>
                  <span className="text-sm tabular-nums text-gray-600">…{l.keyEnd}</span>
                  <span className="text-sm text-gray-600">{l.activations.length} of {l.maxDevices} Macs</span>
                  {l.activations.length > 0 && <span className="text-sm text-gray-600">version {[...new Set(l.activations.map((a) => a.appVersion || "unknown"))].join(", ")}</span>}
                  <span className="text-sm text-gray-600">until {day(l.expiresAt)}</span>
                  <span className="text-sm text-gray-600">{renewalText(l)}</span>
                  {l.getsBetas && <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-medium text-indigo-700">Betas</span>}
                  <span className={`rounded-full px-3 py-1 text-xs font-medium ${colour}`}>{word}</span>
                </button>
                {isOpen && (
                  <div className="space-y-4 bg-gray-50 px-5 py-4 text-sm text-gray-700">
                    <p>Made {day(l.createdAt)}{l.reference ? `, payment ${l.reference}` : ", by hand"}{l.note ? `. ${l.note}` : ""}</p>
                    {l.priceError && <p role="alert" className="text-red-700">The renewal price isn’t settled: {l.priceError}. It is tried again every hour, and a rise waits for its email.</p>}
                    {l.activations.length === 0 ? <p>Not used on any Mac yet.</p> : (
                      <ul className="space-y-2">
                        {l.activations.map((a) => (
                          <li key={a.id} className="flex flex-wrap items-center gap-3">
                            <code>{a.device.slice(0, 8)}</code><span>version {a.appVersion || "unknown"}, last seen {day(a.lastSeen)}</span>
                            <button className={small} onClick={() => act(l, { action: "remove-device", activation: a.id }, "Free this place? That Mac can take one again if there is room.")}>Free place</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button className={small} onClick={() => act(l, { action: "renew" }, `Add a year for ${l.email}?`)}>Add a year</button>
                      <button className={small} onClick={() => act(l, { action: "edit", maxDevices: l.maxDevices + 1 })}>One more Mac</button>
                      {l._count.moves > l.maxDevices && <button className={small} title={`Put on ${l._count.moves} different Macs within a year`} onClick={() => act(l, { action: "reset-moves" }, undefined, `${l.email} can move to new Macs again.`)}>Allow more new Macs</button>}
                      <button className={small} onClick={() => act(l, { action: "betas", isOn: !l.getsBetas }, undefined, l.getsBetas ? `${l.email} gets no more betas. A beta that is installed stays.` : `${l.email} is now offered betas.`)}>{l.getsBetas ? "Stop betas" : "Give betas"}</button>
                      {!l.isRevoked && <button className={small} onClick={() => act(l, { action: "new-key" }, "Make a new key? The old one stops working.")}>New key</button>}
                      {l.isRevoked
                        ? <button className={small} onClick={() => act(l, { action: "restore" })}>Restore</button>
                        : <button className={`${small} text-red-700`} onClick={() => act(l, { action: "revoke" }, `Revoke the licence of ${l.email}? The app stops within a day, or two weeks if that Mac is offline.${l.stripeSubscriptionId ? " This does not stop Stripe billing. Use Cancel now for that." : ""}`)}>Revoke</button>}
                      {l.stripeSubscriptionId && !l.isRevoked && (l.renewal === "active" || l.renewal === "past_due") && (
                        <button className={small} onClick={() => act(l, { action: "stop-renewal" }, `Turn off renewal for ${l.email}? The licence keeps working until ${day(l.expiresAt)}.`, "Renewal turned off in Stripe. The licence updates when Stripe confirms it.")}>Turn off renewal</button>
                      )}
                      {l.stripeSubscriptionId && l.renewal !== "ended" && (
                        <button className={`${small} text-red-700`} onClick={() => act(l, { action: "cancel-now" }, "Cancel now? The licence stops working today and nothing is refunded.")}>Cancel now</button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
