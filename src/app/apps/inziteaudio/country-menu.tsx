"use client";

import { useRouter } from "next/navigation";
import { COUNTRIES } from "@/lib/payments/country";

/** Remembers the country and shows its price. Without scripts the form puts it in the address instead. */
export function CountryMenu({ value }: { value: string }) {
  const router = useRouter();

  function choose(code: string) {
    document.cookie = `country=${code}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("country")) return router.refresh();
    // A country in the address counts before the cookie, so it has to go.
    url.searchParams.delete("country");
    router.replace(url.pathname + url.search + url.hash, { scroll: false });
  }

  return (
    <form method="get" className="mt-4 flex items-center gap-3 text-sm">
      <label htmlFor="country">Price for</label>
      <select id="country" name="country" defaultValue={value} onChange={(e) => choose(e.target.value)} className="rounded-lg border border-current bg-transparent px-3 py-1.5">
        {COUNTRIES.map((c) => (
          <option key={c.code} value={c.code} className="bg-white text-black">{c.name}</option>
        ))}
      </select>
      <noscript><button className="rounded-lg border border-current px-3 py-1.5">Show</button></noscript>
    </form>
  );
}
