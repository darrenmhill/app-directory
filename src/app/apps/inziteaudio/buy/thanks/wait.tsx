"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY = 2000, TRIES = 30;

/** Looks again until Stripe has told the site of the payment, which is usually within seconds. */
export function Wait({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries >= TRIES) return;
    const next = setTimeout(() => {
      router.refresh();
      setTries(tries + 1);
    }, EVERY);
    return () => clearTimeout(next);
  }, [router, tries]);
  return tries < TRIES ? <p role="status" className="mt-5 text-lg text-(--ia-soft)">Getting your key ready…</p> : children;
}
