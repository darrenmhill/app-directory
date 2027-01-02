import { prisma } from "@/lib/prisma";
import { RENEWAL_PRICES, type AppInfo, type Terms } from ".";

/** The app with its terms as they are now: those set in the admin panel, or else those it came with. */
export async function withTerms(app: AppInfo): Promise<AppInfo> {
  const set = await prisma.appTerms.findUnique({ where: { app: app.slug } });
  if (!set) return { ...app, renewalPrice: "bought" };
  const { pricePence, trialDays, licenceDays, maxDevices } = set;
  const renewalPrice = RENEWAL_PRICES.find((r) => r === set.renewalPrice) ?? "bought";
  return { ...app, pricePence, trialDays, licenceDays, maxDevices, renewalPrice };
}

/** For new trials and licences. Those that exist stay as they are, unless `lengthenTrials` is used too, or the renewal price follows the app's. Without a renewal price the one set before stays. */
export async function setTerms(app: string, terms: Terms) {
  await prisma.appTerms.upsert({ where: { app }, create: { app, ...terms }, update: terms });
}

/**
 * Gives trials that are running this length too, counted from their first day, and says how many
 * grew. None gets shorter, and one that is over stays over. The app asks again when its old end comes.
 */
export async function lengthenTrials(app: string, days: number, now = new Date()): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "Trial" SET "endsAt" = "startedAt" + make_interval(days => ${days}::int)
    WHERE "app" = ${app}
      AND "endsAt" > ${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND "endsAt" < "startedAt" + make_interval(days => ${days}::int)`;
}
