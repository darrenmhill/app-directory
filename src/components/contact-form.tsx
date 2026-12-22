"use client";

import { useRef, useState } from "react";
import Turnstile, { type TurnstileHandle } from "./turnstile";

const fieldClass =
  "w-full px-4 py-2 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent-dark text-primary";

export default function ContactForm({
  maxLength,
  turnstileSiteKey,
}: {
  maxLength: number;
  turnstileSiteKey?: string;
}) {
  const turnstile = useRef<TurnstileHandle>(null);
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    const turnstileToken = turnstile.current?.getToken();
    if (turnstileSiteKey && !turnstileToken) {
      setError("Wait for the security check above the button to finish, then send again.");
      return;
    }
    setStatus("sending");
    setError("");

    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, turnstileToken }),
      });
      if (res.ok) {
        setStatus("sent");
        return;
      }
      const body = await res.json().catch(() => null);
      setError(body?.error || "Your message couldn't be sent. Please try again later.");
    } catch {
      setError("Your message couldn't be sent. Check your connection and try again.");
    }
    turnstile.current?.reset();
    setStatus("idle");
  }

  if (status === "sent") {
    return (
      <p role="status" className="p-6 bg-white border border-gray-200 rounded-xl text-primary">
        Thanks, your message has been sent. We&rsquo;ll reply by email.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div>
        <label htmlFor="name" className="block text-sm font-medium text-secondary mb-1">
          Name
        </label>
        <input id="name" name="name" required maxLength={100} autoComplete="name" className={fieldClass} />
      </div>
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-secondary mb-1">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          className={fieldClass}
        />
      </div>
      <div>
        <label htmlFor="message" className="block text-sm font-medium text-secondary mb-1">
          Message
        </label>
        <textarea id="message" name="message" required maxLength={maxLength} rows={7} className={fieldClass} />
      </div>
      {/* Hidden from people; bots that fill in every field are ignored */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {turnstileSiteKey && (
        <Turnstile
          ref={turnstile}
          siteKey={turnstileSiteKey}
          onError={() =>
            setError("The security check couldn't load. Turn off any content blocker for this page, then reload.")
          }
        />
      )}
      <p role="alert" className="text-sm text-red-700 empty:hidden">
        {error}
      </p>
      <button
        type="submit"
        disabled={status === "sending"}
        className="px-6 py-3 bg-primary text-white rounded-lg font-medium hover:bg-secondary disabled:opacity-50 transition-colors"
      >
        {status === "sending" ? "Sending..." : "Send message"}
      </button>
    </form>
  );
}
