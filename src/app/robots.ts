import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// The address is only known when the site runs, not when it is built
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/api/screenshots/"],
        disallow: ["/admin", "/api/"],
      },
    ],
    ...(siteUrl ? { sitemap: `${siteUrl}/sitemap.xml` } : {}),
  };
}
