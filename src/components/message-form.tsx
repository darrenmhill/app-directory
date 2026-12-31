"use client";

import { useState } from "react";

const kinds = [["support", "I need help"], ["problem", "Something is broken"], ["feedback", "I have an idea"]] as const;
const field = "mt-1.5 w-full rounded-lg bg-(--ia-field) px-3.5 py-2.5 text-(--ia-text) ring-1 ring-(--ia-line-strong) placeholder:text-(--ia-faint) focus:outline-none focus:ring-2 focus:ring-accent";

export function MessageForm({ app }: { app: string }) {
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [error, setError] = useState("");
  const [kind, setKind] = useState<string>("support");

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setState("sending");
    setError("");
    try {
      const answer = await fetch("/api/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, app }) });
      if (answer.ok) return setState("sent");
      setError((await answer.json()).error ?? "That didn’t work. Please try again.");
    } catch {
      setError("We couldn’t be reached. Please try again in a moment.");
    }
    setState("writing");
  }

  if (state === "sent") {
    return (
      <div role="status" className="self-start rounded-2xl bg-(--ia-panel) p-8 ring-1 ring-(--ia-line)">
        <h2 className="text-2xl font-bold">Thank you</h2>
        <p className="mt-3 text-(--ia-soft)">Your message has arrived. If you gave an email address, we will answer there.</p>
      </div>
    );
  }
  return (
    <form onSubmit={send} className="self-start rounded-2xl bg-(--ia-panel) p-6 ring-1 ring-(--ia-line) sm:p-8">
      <h2 className="text-2xl font-bold">Write to us</h2>
      <div className="mt-6 space-y-5">
        <label className="block text-sm font-medium">What is it about?
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={field}>
            {kinds.map(([value, title]) => <option key={value} value={value} className="text-black">{title}</option>)}
          </select>
        </label>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium">Name (optional)<input name="name" maxLength={120} autoComplete="name" className={field} /></label>
          <label className="block text-sm font-medium">Email{kind === "feedback" ? " (optional)" : ""}<input name="email" type="email" maxLength={254} autoComplete="email" required={kind !== "feedback"} className={field} /></label>
        </div>
        <label className="block text-sm font-medium">Message<textarea name="text" required minLength={3} maxLength={5000} rows={7} className={field} /></label>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium">App version (optional)<input name="appVersion" maxLength={40} className={field} /></label>
          <label className="block text-sm font-medium">Mac and macOS (optional)<input name="system" maxLength={80} placeholder="M2 Air, macOS 15" className={field} /></label>
        </div>
        <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" />
        {error && <p role="alert" className="text-sm text-(--ia-error)">{error}</p>}
        <button disabled={state === "sending"} className="rounded-full bg-accent px-6 py-3 font-semibold text-[#06181e] hover:bg-accent-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          {state === "sending" ? "Sending…" : "Send"}
        </button>
        <p className="text-xs leading-relaxed text-(--ia-faint)">We use what you write only to answer you and to improve the app.</p>
      </div>
    </form>
  );
}
