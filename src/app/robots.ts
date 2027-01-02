import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { appOnHost, appUrl } from "@/lib/apps";
import { siteUrl } from "@/lib/site";

// The address is only known when the site runs, not when it is built
export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  // An app with an address of its own has a sitemap there
  const app = appOnHost((await headers()).get("host")), origin = app ? appUrl(app) : siteUrl;
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/api/screenshots/"],
        disallow: ["/admin", "/api/"],
      },
    ],
    ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}
