// A plan app's terms and privacy policy are published with its first sale: before a plan of it is
// on sale they are not there, in its pages or in the sitemap.
import type { MetadataRoute } from "next";
import { appUrl, findPlanApp, planApps } from "../apps";
import { prisma } from "../prisma";
import { listPlans, planSettings } from "./plans";

/** What the pages of a plan app are filled from, or null while there are none. */
export async function planLegal(slug: string) {
  const app = findPlanApp(slug);
  if (!app) return null;
  const plans = (await listPlans(app.slug)).filter((plan) => plan.isOnSale);
  return plans.length ? { app, plans, settings: await planSettings(app.slug) } : null;
}

export async function publishedPlanApps() {
  const onSale = await prisma.plan.findMany({ where: { isOnSale: true }, distinct: ["app"], select: { app: true } });
  return planApps().filter((app) => onSale.some((plan) => plan.app === app.slug));
}

/** For the sitemap. */
export async function planPages(): Promise<MetadataRoute.Sitemap> {
  return (await publishedPlanApps()).flatMap((app) =>
    ["/terms", "/privacy"].map((page) => ({ url: appUrl(app) + page, changeFrequency: "monthly" as const, priority: 0.4 })),
  );
}
