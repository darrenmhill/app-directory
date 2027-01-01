"use client";

import { useEffect, useState } from "react";
import { adminFetch, day as dayText } from "@/lib/admin-fetch";
import { apps } from "@/lib/apps";
import type { Downloader } from "@/lib/downloaders";
import type { AppDownloads } from "@/lib/downloads";

const periods = [["today", "Today"], ["week", "Last 7 days"], ["month", "Last 30 days"], ["always", "All"]] as const;
const cell = "px-3 py-2 text-right tabular-nums";

/** One bar for each of the last 30 days. */
function Days({ days }: { days: AppDownloads["days"] }) {
  const most = Math.max(...days.map((d) => d.new));
  return (
    <figure className="mt-6">
      <figcaption className="text-sm text-gray-500">New downloads each day, last 30 days{most > 0 && <>. Most in a day: {most}</>}</figcaption>
      <div className="mt-2 flex h-28 items-stretch gap-0.5 border-b border-gray-300">
        {days.map((d) => (
          <div key={d.day} title={`${dayText(d.day)}: ${d.new} new, ${d.update} updates`} className="group flex flex-1 items-end">
            <div className="w-full rounded-t bg-accent-dark group-hover:bg-accent" style={{ height: most ? `${(d.new / most) * 100}%` : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-gray-500"><span>{dayText(days[0].day)}</span><span>Today</span></div>
      <details className="mt-3 text-sm text-gray-700">
        <summary className="cursor-pointer">Day by day</summary>
        <table className="mt-2 w-full max-w-md">
          <thead><tr className="text-left text-gray-500"><th className="py-2 font-medium">Day</th><th className={`${cell} font-medium`}>New</th><th className={`${cell} font-medium`}>Updates</th></tr></thead>
          <tbody>{[...days].reverse().map((d) => <tr key={d.day} className="border-t border-gray-100"><td className="py-2">{dayText(d.day)}</td><td className={cell}>{d.new}</td><td className={cell}>{d.update}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

/** Those who chose to say who they are. */
function People() {
  const [people, setPeople] = useState<Downloader[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminFetch<Downloader[]>("/api/admin/downloaders").then(setPeople, (e: Error) => setError(e.message));
  }, []);
  async function remove(p: Downloader) {
    if (!window.confirm(`Delete ${p.name || p.email}? This can’t be undone.`)) return;
    try {
      await adminFetch("/api/admin/downloaders", "DELETE", { id: p.id });
      setPeople((all) => all?.filter((other) => other.id !== p.id) ?? null);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-gray-900">People who left their details</h2>
      <p className="mt-1 text-sm text-gray-500">The fields are optional, so most downloads have none. Nobody checks that an address is real. Send news only to those marked Yes. Details are deleted after two years.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {people?.length === 0 && <p className="mt-4 text-sm text-gray-500">Nobody yet.</p>}
      {!!people?.length && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-700">
            <thead><tr className="text-gray-500">{["Name", "Email", "App", "News", "Date", ""].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody>{people.map((p) => (
              <tr key={p.id} className="border-t border-gray-100">
                <td className="py-2 pr-4">{p.name || "–"}</td><td className="py-2 pr-4">{p.email ?? "–"}</td><td className="py-2 pr-4">{apps[p.app]?.name ?? p.app}</td><td className="py-2 pr-4">{p.wantsNews ? "Yes" : "No"}</td><td className="py-2 pr-4">{dayText(String(p.createdAt))}</td>
                <td className="py-2 text-right"><button type="button" onClick={() => remove(p)} className="text-red-700 underline underline-offset-2">Delete</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function DownloadsPage() {
  const [found, setFound] = useState<AppDownloads[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminFetch<AppDownloads[]>("/api/admin/downloads").then(setFound, (e: Error) => setError(e.message));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Downloads</h1>
        <p className="mt-1 text-sm text-gray-500">New ones come from the website. Updates are copies of the app updating themselves. Each download that starts is counted, so one person can count more than once.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!found ? !error && <p className="text-gray-500">Loading…</p> : found.length === 0 ? <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">Nothing to download yet.</p> : found.map((a) => (
        <section key={a.app} className="rounded-xl bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900">{apps[a.app]?.name ?? a.app}</h2>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {periods.map(([key, title]) => (
              <div key={key}>
                <dt className="text-sm text-gray-500">{title}</dt>
                <dd><span className="text-2xl font-bold text-gray-900">{a.new[key]}</span> <span className="text-sm text-gray-500">new</span><span className="block text-sm text-gray-500">{a.update[key]} updates</span></dd>
              </div>
            ))}
          </dl>
          <Days days={a.days} />
          {a.versions.length > 0 && (
            <table className="mt-6 w-full max-w-md text-sm text-gray-700">
              <thead><tr className="text-left text-gray-500"><th className="py-2 font-medium">Version</th><th className={`${cell} font-medium`}>New</th><th className={`${cell} font-medium`}>Updates</th></tr></thead>
              <tbody>{a.versions.map((v) => <tr key={v.version} className="border-t border-gray-100"><td className="py-2">{v.version}</td><td className={cell}>{v.new}</td><td className={cell}>{v.update}</td></tr>)}</tbody>
            </table>
          )}
          {a.before > 0 && <p className="mt-4 text-sm text-gray-500">Before days were counted there were {a.before} more, new ones and updates together. They are not in the numbers above.</p>}
        </section>
      ))}
      <People />
    </div>
  );
}
