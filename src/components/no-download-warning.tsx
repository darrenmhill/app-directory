"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** On every admin page while an app on sale has nothing to download. */
export function NoDownloadWarning() {
  const pathname = usePathname();
  const [missing, setMissing] = useState<{ slug: string; name: string }[]>([]);

  useEffect(() => {
    const look = () => void fetch("/api/admin/releases/missing").then((r) => (r.ok ? r.json() : [])).then(setMissing).catch(() => {});
    look();
    window.addEventListener("releases-changed", look);
    return () => window.removeEventListener("releases-changed", look);
  }, [pathname]);

  return missing.map(({ slug, name }) => (
    <div key={slug} role="alert" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-red-300 bg-red-50 px-5 py-4 text-sm text-red-800">
      <p className="min-w-0 flex-1 basis-64"><strong>Nobody can download {name}.</strong> No version is published, so its page says “Download opens soon”.</p>
      {pathname !== "/admin/releases" && <Link href="/admin/releases" className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100">Publish one</Link>}
    </div>
  ));
}
