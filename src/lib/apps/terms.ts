import { prisma } from "@/lib/prisma";
import type { AppInfo, Terms } from ".";

/** The app with its terms as they are now: those set in the admin panel, or else those it came with. */
export async function withTerms(app: AppInfo): Promise<AppInfo> {
  const set = await prisma.appTerms.findUnique({ where: { app: app.slug } });
  if (!set) return app;
  const { pricePence, trialDays, licenceDays, maxDevices } = set;
  return { ...app, pricePence, trialDays, licenceDays, maxDevices };
}

/** For new trials and licences. Those that exist stay as they are. */
export async function setTerms(app: string, terms: Terms) {
  await prisma.appTerms.upsert({ where: { app }, create: { app, ...terms }, update: terms });
}
