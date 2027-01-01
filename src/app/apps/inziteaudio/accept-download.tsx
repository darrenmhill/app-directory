"use client";
import { useRef } from "react";

const input = "mt-1 block w-full rounded-lg border border-(--ia-line-strong) bg-(--ia-panel) px-3 py-2 text-base text-(--ia-text) focus-visible:outline-2 focus-visible:outline-accent";

/** The button that accepts the terms and downloads, below two fields that may stay empty. */
export function AcceptDownload({ slug, download, className, onStart, children }: { slug: string; download: string; className: string; onStart?: () => void; children?: React.ReactNode }) {
  const form = useRef<HTMLFormElement>(null), link = useRef<HTMLAnchorElement>(null);

  function start(event: React.MouseEvent) {
    // Only an address that can't be one stops the download, and says why.
    if (!form.current!.reportValidity()) return event.preventDefault();
    const f = Object.fromEntries(new FormData(form.current!)) as Record<string, string>;
    if (f.name.trim() || f.email.trim()) {
      // Goes on by itself: a download never waits for it, or fails because of it.
      fetch(`/api/apps/${slug}/downloaders`, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: f.name, email: f.email, website: f.website, wantsNews: f.wantsNews === "on" }) }).catch(() => {});
    }
    onStart?.();
  }

  return (
    <form ref={form} onSubmit={(e) => { e.preventDefault(); link.current?.click(); }} className="mt-6">
      <p className="leading-relaxed text-(--ia-soft)">If you like, tell us who you are, so that we can help you get started. You can leave these empty.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Name (optional)<input name="name" autoComplete="name" maxLength={100} className={input} /></label>
        <label className="text-sm">Email (optional)<input name="email" type="email" autoComplete="email" maxLength={254} className={input} /></label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm"><input name="wantsNews" type="checkbox" className="mt-0.5 size-4 accent-accent" />Also email me news and offers from Inzite</label>
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
      <div className="mt-6 flex flex-wrap gap-3">
        <a ref={link} href={download} onClick={start} className={className}>Accept and download</a>
        {children}
      </div>
      {/* So that Enter in a field works */}
      <button type="submit" hidden />
    </form>
  );
}
