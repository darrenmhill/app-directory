"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** In the admin menu: how many support messages and problem reports wait for an answer. */
export function OpenReports() {
  const pathname = usePathname();
  const [open, setOpen] = useState(0);

  useEffect(() => {
    const look = () => void fetch("/api/admin/overview").then((r) => (r.ok ? r.json() : [])).then((apps: { open: number }[]) => setOpen(apps.reduce((sum, a) => sum + a.open, 0))).catch(() => {});
    look();
    const again = setInterval(look, 60_000);
    window.addEventListener("support-changed", look);
    return () => {
      clearInterval(again);
      window.removeEventListener("support-changed", look);
    };
  }, [pathname]);

  return open > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold tabular-nums text-primary">{open}<span className="sr-only"> open</span></span>;
}
