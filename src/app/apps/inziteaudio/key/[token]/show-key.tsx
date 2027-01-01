"use client";

import Link from "next/link";
import { useState } from "react";
import type { Shown } from "./actions";

const button = "rounded-full bg-accent px-6 py-3 font-semibold text-[#06181e] hover:bg-accent-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";
const heading = "text-4xl font-bold tracking-tight";

export function Gone({ lostKey }: { lostKey: string }) {
  return (
    <div role="status">
      <h1 className={heading}>This link has already been used or has expired.</h1>
      <p className="mt-5 text-lg">
        <Link href={lostKey} className="text-(--ia-accent) underline underline-offset-4">Ask for a new key</Link>
      </p>
    </div>
  );
}

/** The key is kept only here, in the page, and is never in an address. `isPart` is for a page with a heading of its own. */
export function ShowKey({ show: ask, purpose, appName, keyEnd, lostKey, isPart = false }: { show: () => Promise<Shown>; purpose: "deliver" | "lost"; appName: string; keyEnd: string; lostKey: string; isPart?: boolean }) {
  const Heading = isPart ? "h2" : "h1";
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function show() {
    setBusy(true);
    setError("");
    try {
      setShown(await ask());
    } catch {
      setError("That didn’t work. Please try again.");
      setBusy(false);
    }
  }

  async function copy(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      setError("It couldn’t be copied. Select the key and copy it.");
    }
  }

  if (shown && "gone" in shown) return <Gone lostKey={lostKey} />;

  return (
    <>
      <Heading className={heading}>{purpose === "lost" ? "Make a new key" : `Your ${appName} key`}</Heading>
      {shown ? (
        <div role="status" className="mt-6">
          <p className="overflow-x-auto rounded-lg bg-(--ia-field) px-4 py-3 font-mono text-lg ring-1 ring-(--ia-line-strong) select-all">{shown.key}</p>
          <button onClick={() => copy(shown.key)} className={`mt-4 ${button}`}>{copied ? "Copied" : "Copy"}</button>
          <p className="mt-4 text-(--ia-soft)">Keep it safe. This page won&rsquo;t show it again.</p>
        </div>
      ) : (
        <>
          {purpose === "lost" && (
            <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">Your old key ending in {keyEnd} will stop working, and your Macs will need the new key.</p>
          )}
          <button onClick={show} disabled={busy} className={`mt-8 ${button}`}>{purpose === "lost" ? "Make my new key" : "Show my key"}</button>
        </>
      )}
      {error && <p role="alert" className="mt-4 text-sm text-(--ia-error)">{error}</p>}
    </>
  );
}
