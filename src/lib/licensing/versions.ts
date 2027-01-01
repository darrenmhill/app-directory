import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/** Adds to a computer's list of versions if this isn't the one it had last. */
export async function noteVersion(app: string, device: string, version: string, now: Date, db: Prisma.TransactionClient = prisma) {
  // Anyone can send anything here, so only what looks like a version is kept.
  if (!/^\d{1,4}(\.\d{1,4}){1,2}$/.test(version)) return;
  const last = await db.versionSeen.findFirst({ where: { app, device }, orderBy: { at: "desc" } });
  if (last?.version === version) return;
  if (!last) {
    // From before this list was kept: what it had is known, and since when at the latest.
    const old = (await db.activation.findFirst({ where: { device, licence: { app } }, orderBy: { lastSeen: "desc" } })) ?? (await db.trial.findUnique({ where: { app_device: { app, device } } }));
    if (old?.appVersion && old.appVersion !== version) await db.versionSeen.create({ data: { app, device, version: old.appVersion, at: old.lastSeen < now ? old.lastSeen : now } });
  }
  await db.versionSeen.create({ data: { app, device, version, at: now } });
}

export interface User {
  app: string;
  device: string;
  /** Of the licence on this computer; null in a trial. */
  licence: { email: string; name: string; keyEnd: string; isActive: boolean } | null;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  version: string;
  firstSeen: Date;
  lastSeen: Date;
  /** Newest first. */
  history: { version: string; at: Date }[];
}

/** How many computers are in a trial now. One with a licence that runs isn't, even if its trial had days left. */
export async function runningTrials(app: string, now: Date): Promise<number> {
  const devices = (await prisma.trial.findMany({ where: { app, endsAt: { gt: now } }, select: { device: true } })).map((t) => t.device);
  const licensed = await prisma.activation.findMany({ where: { device: { in: devices }, licence: { app, isRevoked: false, expiresAt: { gt: now } } }, distinct: ["device"], select: { device: true } });
  return devices.length - licensed.length;
}

/** Every computer that has used an app, the last seen first. */
export async function users(app?: string, now = new Date()): Promise<User[]> {
  const most = 2000;
  const [trials, activations] = await Promise.all([
    prisma.trial.findMany({ where: { app }, orderBy: { lastSeen: "desc" }, take: most }),
    prisma.activation.findMany({ where: { licence: { app } }, orderBy: { lastSeen: "desc" }, take: most, include: { licence: true } }),
  ]);
  const found = new Map<string, User>();
  for (const t of trials) {
    found.set(`${t.app} ${t.device}`, { app: t.app, device: t.device, licence: null, trialStartedAt: t.startedAt, trialEndsAt: t.endsAt, version: t.appVersion, firstSeen: t.startedAt, lastSeen: t.lastSeen, history: [] });
  }
  // Oldest first, so that of several licences on one computer the last used one stays.
  for (const a of activations.reverse()) {
    const { app, email, name, keyEnd, isRevoked, expiresAt } = a.licence, old = found.get(`${app} ${a.device}`), isLater = !old || a.lastSeen >= old.lastSeen;
    found.set(`${app} ${a.device}`, {
      app, device: a.device, licence: { email, name, keyEnd, isActive: !isRevoked && expiresAt > now }, trialStartedAt: old?.trialStartedAt ?? null, trialEndsAt: old?.trialEndsAt ?? null,
      version: isLater ? a.appVersion : old.version, firstSeen: old && old.firstSeen < a.firstSeen ? old.firstSeen : a.firstSeen, lastSeen: isLater ? a.lastSeen : old.lastSeen, history: [],
    });
  }
  const seen = await prisma.versionSeen.findMany({ where: { app, device: { in: [...new Set([...found.values()].map((u) => u.device))] } }, orderBy: { at: "desc" } });
  for (const { app, device, version, at } of seen) found.get(`${app} ${device}`)?.history.push({ version, at });
  return [...found.values()].sort((a, b) => b.lastSeen.getTime() - a.lastSeen.getTime());
}
