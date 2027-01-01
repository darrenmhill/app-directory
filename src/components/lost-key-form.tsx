"use client";

import { useRef, useState } from "react";
import Turnstile, { type TurnstileHandle } from "./turnstile";

const field = "mt-1.5 w-full rounded-lg bg-(--ia-field) px-3.5 py-2.5 text-(--ia-text) ring-1 ring-(--ia-line-strong) focus:outline-none focus:ring-2 focus:ring-accent";

export function LostKeyForm({ app, turnstileSiteKey }: { app: string; turnstileSiteKey?: string }) {
  const turnstile = useRef<TurnstileHandle>(null);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [error, setError] = useState("");

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const turnstileToken = turnstile.current?.getToken();
    if (turnstileSiteKey && !turnstileToken) return setError("Wait for the security check above the button to finish, then send again.");
    setState("sending");
    setError("");
    try {
      const answer = await fetch(`/api/apps/${app}/lost-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, turnstileToken }) });
      if (answer.ok) return setState("sent");
      setError((await answer.json().catch(() => ({}))).error ?? "That didn’t work. Please try again.");
    } catch {
      setError("We couldn’t be reached. Please try again in a moment.");
    }
    turnstile.current?.reset();
    setState("writing");
  }

  return (
    <section id="lost-key" className="scroll-mt-6 rounded-2xl bg-(--ia-panel) p-6 ring-1 ring-(--ia-line) sm:p-8">
      <h2 className="text-2xl font-bold">Find your licence</h2>
      {state === "sent" ? (
        <p role="status" className="mt-3 text-(--ia-soft)">If a licence uses this address, we have sent it a link. Open it within an hour and make your new key there. The old one then stops working.</p>
      ) : (
        <form onSubmit={send} className="mt-3 space-y-5">
          <p className="text-(--ia-soft)">Lost your key? Enter the email address you bought with. We email you a link that shows it’s yours and gives you a new key.</p>
          <label className="block text-sm font-medium">Email address on the licence
            <input name="email" type="email" required maxLength={254} autoComplete="email" className={field} />
          </label>
          {turnstileSiteKey && <Turnstile ref={turnstile} siteKey={turnstileSiteKey} onError={() => setError("The security check couldn’t load. Turn off any content blocker for this page, then reload.")} />}
          {error && <p role="alert" className="text-sm text-(--ia-error)">{error}</p>}
          <button disabled={state === "sending"} className="rounded-full bg-accent px-6 py-3 font-semibold text-[#06181e] hover:bg-accent-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
            {state === "sending" ? "Sending…" : "Send me a link"}
          </button>
        </form>
      )}
    </section>
  );
}
