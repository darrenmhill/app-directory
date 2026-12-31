"use client";

import { useCallback, useEffect, useState } from "react";
import { apps } from "@/lib/apps";
import { adminFetch, day } from "@/lib/admin-fetch";

interface Release { id: string; app: string; version: string; build: number; notes: string; size: number; isPublished: boolean; downloads: number; createdAt: string }
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";
const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800";

export default function ReleasesPage() {
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [error, setError] = useState("");
  const [isSending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setReleases(await adminFetch<Release[]>("/api/admin/releases"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function change(r: Release, method: "PATCH" | "DELETE", body?: object, question?: string) {
    if (question && !window.confirm(question)) return;
    setError("");
    try {
      await adminFetch(`/api/admin/releases/${r.id}`, method, body);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setError("");
    setSending(true);
    try {
      const answer = await fetch("/api/admin/releases", { method: "POST", body: new FormData(form) });
      const data = await answer.json().catch(() => ({}));
      if (!answer.ok) throw new Error(data.error ?? "That didn’t work.");
      form.reset();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(false);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">Releases</h1>
      <form onSubmit={add} className="grid items-end gap-4 rounded-xl bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-gray-600">App<select name="app" className={input}>{Object.values(apps).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
        <label className="text-sm text-gray-600">Disk image (.dmg)<input name="disk" type="file" accept=".dmg" required className={input} /></label>
        <label className="text-sm text-gray-600">Update (.update)<input name="update" type="file" accept=".update" required className={input} /></label>
        <button disabled={isSending} className="rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">{isSending ? "Uploading…" : "Upload"}</button>
        <p className="text-sm text-gray-500 sm:col-span-2 lg:col-span-4">scripts/release.sh makes both files. Nobody sees a release until you publish it.</p>
      </form>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!releases ? <p className="text-gray-500">Loading…</p> : releases.length === 0 ? <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">No releases yet. The page says that the download opens soon.</p> : releases.map((r) => (
        <article key={r.id} className="flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl bg-white p-5 shadow-sm">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-medium text-gray-900">{apps[r.app]?.name ?? r.app} {r.version} <span className="font-normal text-gray-500">build {r.build}</span></h2>
            <p className="mt-1 text-sm text-gray-500">{day(r.createdAt)}, {(r.size / 1e6).toFixed(1)} MB, {r.downloads} downloads and updates</p>
            {r.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-800">{r.notes}</p>}
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${r.isPublished ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-700"}`}>{r.isPublished ? "Published" : "Not published"}</span>
          {r.isPublished
            ? <button className={small} onClick={() => change(r, "PATCH", { isPublished: false }, "Withdraw it? Those who have it keep it.")}>Withdraw</button>
            : <><button className={small} onClick={() => change(r, "PATCH", { isPublished: true }, `Publish ${r.version}? Every copy of the app will offer it.`)}>Publish</button><button className={`${small} text-red-700`} onClick={() => change(r, "DELETE", undefined, "Delete this release?")}>Delete</button></>}
        </article>
      ))}
    </div>
  );
}
