import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { appOnHost } from "@/lib/apps";
import { prisma } from "@/lib/prisma";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const app = appOnHost((await headers()).get("host"));
  if (app) {
    return ["", "/buy", "/support"].map((page) => ({
      url: `https://${app.host}${page || "/"}`,
      changeFrequency: "monthly" as const,
      priority: page ? 0.4 : 1,
    }));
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

  return [
    {
      url: `${siteUrl || "http://localhost:3000"}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}
