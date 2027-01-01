"use client";

import { useState } from "react";

const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50";
export interface NewLink { link: string; email: string; emailed: boolean }

/** After a new key is made in the admin panel: its one-time link, for when the email doesn't arrive. */
export function KeyLinkCard({ link, email, emailed, onDone }: NewLink & { onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="rounded-xl border border-accent bg-white p-5 shadow-sm">
      <p className="text-sm text-gray-600">
        {emailed ? `A new key was made and this link was emailed to ${email}. If it doesn’t arrive, send it to them yourself.` : `A new key was made, but the email to ${email} failed. Send them this link yourself.`} It shows the key once, within 72 hours, so don’t open it unless the key is yours. It isn’t shown here again.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <code className="min-w-0 select-all break-all rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-900">{link}</code>
        <button className={small} onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy link"}</button>
        <button className={small} onClick={onDone}>Done</button>
      </div>
    </div>
  );
}
