"use client";

import { useRef, useState } from "react";
import Turnstile, { type TurnstileHandle } from "./turnstile";

const kinds = [["support", "I need help"], ["problem", "Something is broken"], ["feedback", "I have an idea"]] as const;
const field = "mt-1.5 w-full rounded-lg bg-(--ia-field) px-3.5 py-2.5 text-(--ia-text) ring-1 ring-(--ia-line-strong) placeholder:text-(--ia-faint) focus:outline-none focus:ring-2 focus:ring-accent";

export function MessageForm({ app, turnstileSiteKey }: { app: string; turnstileSiteKey?: string }) {
  const turnstile = useRef<TurnstileHandle>(null);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [error, setError] = useState("");
  const [kind, setKind] = useState<string>("support");

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const turnstileToken = turnstile.current?.getToken();
    if (turnstileSiteKey && !turnstileToken) return setError("Wait for the security check above the button to finish, then send again.");
    setState("sending");
    setError("");
    try {
      const answer = await fetch("/api/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, app, turnstileToken }) });
      if (answer.ok) return setState("sent");
      setError((await answer.json()).error ?? "That didn’t work. Please try again.");
    } catch {
      setError("We couldn’t be reached. Please try again in a moment.");
    }
    turnstile.current?.reset();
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
          <label className="block text-sm font-medium">Name (optional)<input name="name" maxLength={100} autoComplete="name" className={field} /></label>
          <label className="block text-sm font-medium">Email{kind === "feedback" ? " (optional)" : ""}<input name="email" type="email" maxLength={254} autoComplete="email" required={kind !== "feedback"} className={field} /></label>
        </div>
        <label className="block text-sm font-medium">Message<textarea name="text" required minLength={3} maxLength={5000} rows={7} className={field} /></label>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium">App version (optional)<input name="appVersion" maxLength={40} className={field} /></label>
          <label className="block text-sm font-medium">Mac and macOS (optional)<input name="system" maxLength={80} placeholder="M2 Air, macOS 15" className={field} /></label>
        </div>
        <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" />
        {turnstileSiteKey && <Turnstile ref={turnstile} siteKey={turnstileSiteKey} onError={() => setError("The security check couldn’t load. Turn off any content blocker for this page, then reload.")} />}
        {error && <p role="alert" className="text-sm text-(--ia-error)">{error}</p>}
        <button disabled={state === "sending"} className="rounded-full bg-accent px-6 py-3 font-semibold text-[#06181e] hover:bg-accent-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          {state === "sending" ? "Sending…" : "Send"}
        </button>
        <p className="text-xs leading-relaxed text-(--ia-faint)">We use what you write only to answer you and to improve the app.</p>
      </div>
    </form>
  );
}
