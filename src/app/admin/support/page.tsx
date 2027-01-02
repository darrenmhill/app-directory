"use client";

import { useCallback, useEffect, useState } from "react";
import { apps } from "@/lib/apps";
import { adminFetch, day } from "@/lib/admin-fetch";

interface Message { id: string; app: string; kind: string; email: string; name: string; text: string; appVersion: string; system: string; status: string; note: string; createdAt: string; details: { size: number } | null }

const states = [["open", "Open"], ["answered", "Answered"], ["closed", "Closed"], ["", "All"]] as const;
const kinds: Record<string, [string, string]> = { support: ["Support", "bg-blue-100 text-blue-800"], problem: ["Problem", "bg-red-100 text-red-700"], feedback: ["Feedback", "bg-teal-100 text-teal-800"] };
const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";

export default function MessagesPage() {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [status, setStatus] = useState("open");
  const [kind, setKind] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setMessages(await adminFetch<Message[]>(`/api/admin/support?${new URLSearchParams({ status, kind })}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [status, kind]);
  useEffect(() => {
    const wait = setTimeout(load, 0);
    return () => clearTimeout(wait);
  }, [load]);

  async function change(m: Message, method: "PATCH" | "DELETE", body?: object) {
    setError("");
    try {
      await adminFetch(`/api/admin/support/${m.id}`, method, body);
      window.dispatchEvent(new Event("support-changed"));
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">Support and feedback</h1>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg bg-white p-1 shadow-sm">
          {states.map(([value, title]) => (
            <button key={title} aria-pressed={status === value} onClick={() => setStatus(value)} className={`rounded-md px-3 py-1.5 text-sm ${status === value ? "bg-primary text-white" : "text-gray-600 hover:text-gray-900"}`}>{title}</button>
          ))}
        </div>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
          <option value="">Every kind</option>
          {Object.entries(kinds).map(([value, [title]]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!messages ? <p className="text-gray-500">Loading…</p> : messages.length === 0 ? <p className="rounded-xl bg-white p-8 text-center text-gray-500 shadow-sm">Nothing here.</p> : messages.map((m) => (
        <article key={m.id} className="rounded-xl bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
            <span className={`rounded-full px-3 py-1 text-xs font-medium ${kinds[m.kind]?.[1] ?? ""}`}>{kinds[m.kind]?.[0] ?? m.kind}</span>
            <span className="font-medium text-gray-900">{m.name || m.email || "No name"}</span>
            <span>{[apps[m.app]?.name ?? m.app, m.appVersion, m.system].filter(Boolean).join(" · ")}</span>
            <time className="ml-auto" dateTime={m.createdAt}>{day(m.createdAt)}</time>
          </div>
          <p className="mt-3 whitespace-pre-wrap break-words text-gray-800">{m.text}</p>
          <label className="mt-4 block text-xs text-gray-500">Your notes
            <textarea defaultValue={m.note} rows={2} maxLength={5000} onBlur={(e) => e.target.value !== m.note && change(m, "PATCH", { note: e.target.value })} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:border-accent focus:outline-none" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {m.email && <a className={small} href={`mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(`Your message about ${apps[m.app]?.name ?? m.app}`)}`}>Write to {m.email}</a>}
            {m.details && <a className={small} href={`/api/admin/support/${m.id}/details`} download>Technical details ({Math.max(1, Math.round(m.details.size / 1024))} KB)</a>}
            {m.status !== "answered" && <button className={small} onClick={() => change(m, "PATCH", { status: "answered" })}>Mark answered</button>}
            {m.status !== "closed" && <button className={small} onClick={() => change(m, "PATCH", { status: "closed" })}>Close</button>}
            {m.status !== "open" && <button className={small} onClick={() => change(m, "PATCH", { status: "open" })}>Open again</button>}
            <button className={`${small} text-red-700`} onClick={() => window.confirm("Delete this message for good?") && change(m, "DELETE")}>Delete</button>
          </div>
        </article>
      ))}
    </div>
  );
}
