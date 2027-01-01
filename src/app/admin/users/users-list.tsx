"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch, day } from "@/lib/admin-fetch";
import { apps, licenceApps } from "@/lib/apps";
import { SHOWS, type Show, isShown, timeLeft, userState } from "@/lib/licensing/user-state";

interface User { app: string; device: string; licence: { email: string; name: string; keyEnd: string; isActive: boolean } | null; trialStartedAt: string | null; trialEndsAt: string | null; version: string; firstSeen: string; lastSeen: string; history: { version: string; at: string }[] }

const input = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";

const COLOURS = { Licensed: "bg-green-100 text-green-700", Trial: "bg-sky-100 text-sky-800", "Licence ended": "bg-gray-200 text-gray-700", "Trial ended": "bg-gray-200 text-gray-700" };
const time = (at: string) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default function UsersList({ start }: { start: { app: string; show: Show } }) {
  const [data, setData] = useState<{ newest: Record<string, string | null>; users: User[] } | null>(null);
  const [app, setApp] = useState(start.app);
  const [show, setShow] = useState(start.show);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setData(await adminFetch(`/api/admin/users?${new URLSearchParams({ app })}`));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [app]);
  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  const words = search.trim().toLowerCase();
  const shown = (data?.users ?? []).filter((u) => isShown(u, show, now) && [u.licence?.email, u.licence?.name, u.licence?.keyEnd, u.device.slice(0, 8), u.version].some((t) => t?.toLowerCase().includes(words)));
  // The newest trial first: who began lately is what a list of trials is read for.
  if (show === "running" || show === "trials") shown.sort((a, b) => b.trialStartedAt!.localeCompare(a.trialStartedAt!));
  const versions = [...Map.groupBy(data?.users ?? [], (u) => `${apps[u.app]?.name ?? u.app} ${u.version || "unknown"}`)].sort(([a], [b]) => b.localeCompare(a, "en", { numeric: true }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Users</h1>
        <p className="mt-1 text-sm text-gray-500">Every Mac that has used an app, with the version it last reported. A Mac in a trial has no name: all we know is a code made from its hardware.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {versions.length > 0 && (
        <dl className="flex flex-wrap gap-x-8 gap-y-4 rounded-xl bg-white p-5 shadow-sm">
          {versions.map(([name, list]) => <div key={name}><dt className="text-xs text-gray-500">{name}</dt><dd className="text-2xl font-semibold tabular-nums text-gray-900">{list.length}</dd></div>)}
        </dl>
      )}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search users" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by email, name, version or Mac code" className={`${input} max-w-sm`} />
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as Show)} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
          {Object.entries(SHOWS).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
        <select aria-label="App" value={app} onChange={(e) => setApp(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
          <option value="">Every app</option>
          {licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </select>
      </div>
      {!data ? <p className="text-gray-500">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">{words || app || show !== "all" ? "Nothing matches." : "Nobody has used an app yet."}</p>
      ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl bg-white shadow-sm">
          {shown.slice(0, 200).map((u) => {
            const id = `${u.app} ${u.device}`, isOpen = open === id, word = userState(u, now), newest = data.newest[u.app], updates = Math.max(u.history.length - 1, 0);
            return (
              <li key={id}>
                <button aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 text-left hover:bg-gray-50">
                  <span className="min-w-0 flex-1 basis-56"><span className="block truncate font-medium text-gray-900">{u.licence?.email ?? `Mac ${u.device.slice(0, 8)}`}</span><span className="block truncate text-sm text-gray-500">{[u.licence?.name, apps[u.app]?.name ?? u.app, u.licence && `Mac ${u.device.slice(0, 8)}`].filter(Boolean).join(" · ")}</span></span>
                  <span className="text-sm font-medium tabular-nums text-gray-900">{u.version || "unknown"}{newest && u.version !== newest && <span className="font-normal text-amber-700"> (newest is {newest})</span>}</span>
                  <span className="text-sm text-gray-600">{updates === 1 ? "1 update" : `${updates} updates`}</span>
                  <span className="text-sm text-gray-600">last seen {day(u.lastSeen)}</span>
                  <span className={`rounded-full px-3 py-1 text-xs font-medium ${COLOURS[word]}`}>{word}</span>
                  {u.trialStartedAt && u.trialEndsAt && (word === "Trial" || word === "Trial ended" || show === "trials") && (
                    <span className="w-full text-sm tabular-nums text-gray-600">
                      Trial started {time(u.trialStartedAt)}, {new Date(u.trialEndsAt).getTime() > now ? "ends" : "ended"} {time(u.trialEndsAt)}
                      {word === "Trial" && <span className="font-medium text-sky-800"> · {timeLeft(u.trialEndsAt, now)}</span>}
                      {word === "Licensed" && <span className="font-medium text-green-700"> · now licensed</span>}
                    </span>
                  )}
                </button>
                {isOpen && (
                  <div className="space-y-3 bg-gray-50 px-5 py-4 text-sm text-gray-700">
                    <p>First seen {day(u.firstSeen)}{u.trialStartedAt && u.trialEndsAt ? `, trial from ${time(u.trialStartedAt)} to ${time(u.trialEndsAt)}` : ""}{u.licence ? `, key ending in ${u.licence.keyEnd}` : ""}</p>
                    {u.history.length === 0 ? <p>Its versions are listed from the next time it checks in.</p> : (
                      <ol className="space-y-1">{u.history.map((h, i) => <li key={h.at}><span className="font-medium tabular-nums">{h.version}</span> {i === u.history.length - 1 ? "first seen" : "since"} {new Date(h.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</li>)}</ol>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > 200 && <p className="text-sm text-gray-500">The 200 seen last are shown. Search to find others.</p>}
    </div>
  );
}
