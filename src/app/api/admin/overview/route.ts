import { NextResponse } from "next/server";
import { licenceApps } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { runningTrials } from "@/lib/licensing/versions";
import { prisma } from "@/lib/prisma";

const DAY = 24 * 3600 * 1000;

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date(), soon = new Date(now.getTime() + 30 * DAY), lately = new Date(now.getTime() - 30 * DAY);
  const active = { isRevoked: false, expiresAt: { gt: now } };
  const perApp = await Promise.all(
    licenceApps().map(async ({ slug, name }) => {
      const [licences, ending, trials, newTrials, open] = await Promise.all([
        prisma.licence.count({ where: { app: slug, ...active } }),
        prisma.licence.count({ where: { app: slug, isRevoked: false, expiresAt: { gt: now, lt: soon } } }),
        runningTrials(slug, now),
        prisma.trial.count({ where: { app: slug, startedAt: { gt: lately } } }),
        prisma.message.count({ where: { app: slug, status: "open" } }),
      ]);
      return { slug, name, licences, ending, trials, newTrials, open };
    }),
  );
  return NextResponse.json(perApp);
}
