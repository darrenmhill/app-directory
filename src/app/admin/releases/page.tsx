"use client";

import { useCallback, useEffect, useState } from "react";
import { apps, licenceApps } from "@/lib/apps";
import { adminFetch, day } from "@/lib/admin-fetch";

interface Release { id: string; app: string; version: string; build: number; notes: string; customNotes: string; size: number; isPublished: boolean; isBeta: boolean; isOld: boolean; bytes: number; downloads: number; createdAt: string }
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";
const input = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800";

/** The admin's own notes for one release, shown by the app instead of the signed ones. */
function NotesForm({ saved, save }: { saved: string; save: (customNotes: string) => Promise<boolean> }) {
  const [text, setText] = useState(saved);
  const [isSaved, setSaved] = useState(false);
  const [isSaving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    if (await save(text)) {
      setText(text.trim());
      setSaved(true);
    }
    setSaving(false);
  }

  return (
    <form onSubmit={submit} className="basis-full">
      <label className="block text-sm text-gray-600">Release notes<textarea value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} maxLength={1000} rows={3} readOnly={isSaving} className={input} /></label>
      <p className="mt-1 text-sm text-gray-500">Leave empty for the standard notes. Do not describe security fixes; write only “Security improvements.”</p>
      <div className="mt-2 flex items-center gap-3">
        <button disabled={isSaving} className={small}>Save</button>
        <span role="status" className="text-sm text-green-700">{isSaved ? "Saved" : ""}</span>
      </div>
    </form>
  );
}

export default function ReleasesPage() {
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [error, setError] = useState("");
  const [isSending, setSending] = useState(false);
  const [isCleaning, setCleaning] = useState(false);

  const load = useCallback(async () => {
    try {
      setReleases(await adminFetch<Release[]>("/api/admin/releases"));
      window.dispatchEvent(new Event("releases-changed"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function change(r: Release, method: "PATCH" | "DELETE", body?: object, question?: string) {
    if (question && !window.confirm(question)) return false;
    setError("");
    try {
      await adminFetch(`/api/admin/releases/${r.id}`, method, body);
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  async function clean(app: string, old: Release[]) {
    if (!window.confirm(`Remove ${old.map((r) => r.version).join(", ")} from the site? Nobody is given these any more, and those who have one keep it. They can’t be uploaded again.`)) return;
    setError("");
    setCleaning(true);
    try {
      await adminFetch("/api/admin/releases/clean", "POST", { app });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setCleaning(false);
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
        <label className="text-sm text-gray-600">App<select name="app" className={input}>{licenceApps().map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
        <label className="text-sm text-gray-600">Disk image (.dmg)<input name="disk" type="file" accept=".dmg" required className={input} /></label>
        <label className="text-sm text-gray-600">Update (.update)<input name="update" type="file" accept=".update" required className={input} /></label>
        <button disabled={isSending} className="rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">{isSending ? "Uploading…" : "Upload"}</button>
        <p className="text-sm text-gray-500 sm:col-span-2 lg:col-span-4">scripts/release.sh makes both files. Nobody sees a release until you publish it. “Offer as beta” shows it only to licences with “Give betas” on, under Licences.</p>
      </form>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {licenceApps().map((a) => {
        const mine = releases?.filter((r) => r.app === a.slug) ?? [], old = mine.filter((r) => r.isOld), size = (some: Release[]) => `${(some.reduce((n, r) => n + r.bytes, 0) / 1e6).toFixed(0)} MB`;
        return mine.length > 0 && (
          <div key={a.slug} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white px-5 py-4 text-sm text-gray-700 shadow-sm">
            <p className="min-w-0 flex-1 basis-64">{a.name}: {mine.length} {mine.length === 1 ? "version takes" : "versions take"} {size(mine)} on Railway. {old.length ? `${old.length} of them, ${size(old)}, ${old.length === 1 ? "is" : "are"} no longer given to anyone.` : "All are still needed."}</p>
            {old.length > 0 && <button disabled={isCleaning} className={small} onClick={() => clean(a.slug, old)}>{isCleaning ? "Removing…" : `Remove ${old.length} old ${old.length === 1 ? "version" : "versions"}`}</button>}
          </div>
        );
      })}
      {!releases ? <p className="text-gray-500">Loading…</p> : releases.length === 0 ? <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">No releases yet. The page says that the download opens soon.</p> : releases.map((r) => (
        <article key={r.id} className="flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl bg-white p-5 shadow-sm">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-medium text-gray-900">{apps[r.app]?.name ?? r.app} {r.version} <span className="font-normal text-gray-500">build {r.build}</span></h2>
            <p className="mt-1 text-sm text-gray-500">{day(r.createdAt)}, {(r.size / 1e6).toFixed(1)} MB, {r.downloads} downloads and updates</p>
            {r.notes && <div className="mt-2 text-sm"><p className="text-gray-500">Signed notes</p><p className="whitespace-pre-wrap text-gray-800">{r.notes}</p></div>}
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${r.isPublished ? "bg-green-100 text-green-700" : r.isBeta ? "bg-indigo-100 text-indigo-700" : "bg-gray-200 text-gray-700"}`}>{r.isPublished ? "Published" : r.isBeta ? "Beta" : "Not published"}</span>
          {r.isPublished
            ? <button className={small} onClick={() => change(r, "PATCH", { isPublished: false }, releases?.some((o) => o.id !== r.id && o.app === r.app && o.isPublished) ? "Withdraw it? Those who have it keep it." : "This is the only published version. Withdraw it and nobody can download the app until you publish another. Continue?")}>Withdraw</button>
            : <><button className={small} onClick={() => change(r, "PATCH", { isPublished: true }, `Publish ${r.version}? Every copy of the app will offer it.`)}>Publish</button>{r.isBeta ? <button className={small} onClick={() => change(r, "PATCH", { isBeta: false }, "End this beta? Those who have it keep it.")}>End beta</button> : <><button className={small} onClick={() => change(r, "PATCH", { isBeta: true }, `Offer ${r.version} as a beta? Only licences that get betas see it.`)}>Offer as beta</button><button className={`${small} text-red-700`} onClick={() => change(r, "DELETE", undefined, "Delete this release?")}>Delete</button></>}</>}
          <NotesForm saved={r.customNotes} save={(customNotes) => change(r, "PATCH", { customNotes })} />
        </article>
      ))}
    </div>
  );
}
