import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { appOnHost, appUrl, licenceApps, type AppInfo } from "@/lib/apps";
import { filmed, films } from "@/app/apps/inziteaudio/films";
import { planPages } from "@/lib/plans/legal";
import { prisma } from "@/lib/prisma";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const app = appOnHost((await headers()).get("host"));
  if (app) {
    return appPages(app);
  }

  let lastModified = new Date();
  try {
    const latest = await prisma.project.findFirst({
      where: { isExcluded: false },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    });
    if (latest) lastModified = latest.updatedAt;
  } catch {
    // Fall back to now if the database is unavailable
  }

  const origin = siteUrl || "http://localhost:3000";
  return [
    {
      url: `${origin}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${origin}/contact`,
      changeFrequency: "yearly",
      priority: 0.5,
    },
    ...["/terms", "/privacy"].map((page) => ({ url: origin + page, changeFrequency: "yearly" as const, priority: 0.3 })),
    ...licenceApps().filter((a) => !a.host).flatMap(appPages),
    // Empty if the database is unavailable, like the date above
    ...(await planPages().catch(() => [])),
    ...countsharpPages(origin),
    ...realmquest2Pages(origin),
  ];
}

// RealmQuest 2.0 marketing site: English only at /realmquest2.
// Keep in sync with the rewrites in next.config.ts.
function realmquest2Pages(origin: string): MetadataRoute.Sitemap {
  const pages = [
    { path: "", changeFrequency: "monthly", priority: 0.8 },
    { path: "/support", changeFrequency: "yearly", priority: 0.5 },
    { path: "/privacy", changeFrequency: "yearly", priority: 0.3 },
  ] as const;
  return pages.map(({ path, changeFrequency, priority }) => ({
    url: `${origin}/realmquest2${path}`,
    changeFrequency,
    priority,
  }));
}

// CountSharp marketing site: English at /countsharp, translations at /countsharp/<lang>.
// Keep in sync with the rewrites in next.config.ts and the hreflang links in public/countsharp.
const countsharpLanguages: Record<string, string> = {
  en: "",
  es: "/es",
  "es-MX": "/es-mx",
  fr: "/fr",
  de: "/de",
  it: "/it",
  "pt-BR": "/pt-br",
  ja: "/ja",
};

function countsharpPages(origin: string): MetadataRoute.Sitemap {
  const pages = [
    { path: "", changeFrequency: "monthly", priority: 0.8 },
    { path: "/support", changeFrequency: "yearly", priority: 0.5 },
    { path: "/privacy", changeFrequency: "yearly", priority: 0.3 },
  ] as const;
  return Object.values(countsharpLanguages).flatMap((prefix) =>
    pages.map(({ path, changeFrequency, priority }) => ({
      url: `${origin}/countsharp${prefix}${path}`,
      changeFrequency,
      priority,
      alternates: {
        languages: {
          ...Object.fromEntries(
            Object.entries(countsharpLanguages).map(([lang, p]) => [lang, `${origin}/countsharp${p}${path}`]),
          ),
          "x-default": `${origin}/countsharp${path}`,
        },
      },
    })),
  );
}

// Apps with downloads and licences here, from src/lib/apps
function appPages(app: AppInfo): MetadataRoute.Sitemap {
  const file = (name: string) => new URL(`/apps/${app.slug}/${name}`, appUrl(app)).href;
  const shown: Record<string, (typeof films)[keyof typeof films][]> = app.slug === "inziteaudio" ? { "": [films.tuning, films.karaoke], "/karaoke": [films.karaoke] } : {};
  return ["", "/karaoke", "/buy", "/support", "/terms", "/privacy"].map((page) => ({
    url: appUrl(app) + page,
    changeFrequency: "monthly",
    priority: page === "/karaoke" || !page ? 0.8 : 0.4,
    ...(shown[page] ? { videos: shown[page].map((f) => ({ title: f.name, thumbnail_loc: file(f.poster), description: f.text, content_loc: file(f.file), duration: f.seconds, publication_date: filmed })) } : {}),
  }));
}
