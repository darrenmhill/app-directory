import type { NextConfig } from "next";
import { licenceApps, planApps, planRewrites, routes } from "./src/lib/apps";

const nextConfig: NextConfig = {
  output: "standalone",
  // Kept in memory for src/middleware.ts before anything is checked. No form here is near this.
  experimental: { proxyClientMaxBodySize: "1mb" },
  // Uploads pass by src/middleware.ts, which does this for the rest
  headers: async () => ["/api/admin/releases", "/api/admin/projects/:id/screenshot"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
  // Pictures are made at the size they are shown, so turn off the public /_next/image endpoint
  images: { unoptimized: true },
  serverExternalPackages: ["@prisma/client"],
  redirects: async () => licenceApps().flatMap((app) => routes(app).redirects),
  // App marketing sites are static files in public/<app>/; serve them at clean URLs
  async rewrites() {
    const sites = [
      { source: "/countsharp", destination: "/countsharp/index.html" },
      { source: "/countsharp/privacy", destination: "/countsharp/privacy.html" },
      { source: "/countsharp/support", destination: "/countsharp/support.html" },
      // Translations live in public/countsharp/<lang>/ (English stays at the URLs above)
      { source: "/countsharp/:lang(es|es-mx|fr|de|it|pt-br|ja)", destination: "/countsharp/:lang/index.html" },
      {
        source: "/countsharp/:lang(es|es-mx|fr|de|it|pt-br|ja)/:page(privacy|support)",
        destination: "/countsharp/:lang/:page.html",
      },
      // RealmQuest 2.0 marketing site (English only for now)
      { source: "/realmquest2", destination: "/realmquest2/index.html" },
      { source: "/realmquest2/privacy", destination: "/realmquest2/privacy.html" },
      { source: "/realmquest2/support", destination: "/realmquest2/support.html" },
    ];
    // Before files, so that "/" of an app's own address is its page
    const apps = [...licenceApps().flatMap((app) => routes(app).rewrites), ...planApps().flatMap(planRewrites)];
    return { beforeFiles: apps, afterFiles: sites, fallback: [] };
  },
};

export default nextConfig;
