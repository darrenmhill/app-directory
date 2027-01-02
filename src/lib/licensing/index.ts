import { noteVersion } from "./versions";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { findApp, findLicenceApp, type AppInfo } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { hashKey, makeKey, tidyKey } from "./keys";
import { seal, type Pass } from "./pass";

const DAY = 24 * 3600 * 1000;
/** How long a licensed app works without reaching the server. */
export const OFFLINE_DAYS = 14;
/** New computers a licence can go to in a year, beyond as many as it covers. Going back to an old one is free. */
export const MOVES = 4;

export type Problem = "unknown-key" | "other-app" | "revoked" | "expired" | "too-many-devices" | "too-many-moves" | "trial-over";

export interface Question {
  app: AppInfo;
  device: string;
  nonce: string;
  key?: string;
  version?: string;
}
export type Answer = { pass: string; kind: Pass["kind"] } | { problem: Problem; endedAt?: number };

const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

/** What an app may do on this computer now. The first question starts its trial, or answers null if that isn't allowed now. */
export async function check(q: Question, now?: Date): Promise<Answer>;
export async function check(q: Question, now: Date, mayStart: () => boolean): Promise<Answer | null>;
export async function check(q: Question, now = new Date(), mayStart = () => true): Promise<Answer | null> {
  return q.key ? checkKey(q, q.key, now) : checkTrial(q, now, mayStart);
}

async function checkTrial({ app, device, nonce, version = "" }: Question, now: Date, mayStart: () => boolean): Promise<Answer | null> {
  const isKnown = await prisma.trial.count({ where: { app: app.slug, device } });
  if (!isKnown && !mayStart()) return null;
  await noteVersion(app.slug, device, version, now);
  // The first start counts, whatever is deleted or reinstalled on the computer since.
  const trial = await prisma.trial.upsert({
    where: { app_device: { app: app.slug, device } },
    create: { app: app.slug, device, startedAt: now, endsAt: new Date(now.getTime() + app.trialDays * DAY), appVersion: version, lastSeen: now },
    update: { appVersion: version, lastSeen: now },
  });
  if (trial.endsAt <= now) return { problem: "trial-over", endedAt: seconds(trial.endsAt) };
  const until = seconds(trial.endsAt);
  return { kind: "trial", pass: seal({ v: 1, app: app.slug, device, kind: "trial", until, refresh: until, issued: seconds(now), nonce }) };
}

async function checkKey({ app, device, nonce, version = "" }: Question, key: string, now: Date): Promise<Answer> {
  return prisma.$transaction(async (db): Promise<Answer> => {
    const found = await db.licence.findUnique({ where: { keyHash: hashKey(key) }, select: { id: true } });
    if (!found) return { problem: "unknown-key" };
    // One at a time for each licence, so that two computers can't both take the last place.
    await db.$queryRaw(Prisma.sql`SELECT "id" FROM "Licence" WHERE "id" = ${found.id} FOR UPDATE`);
    const licence = await db.licence.findUniqueOrThrow({ where: { id: found.id }, include: { activations: true } });
    // The key may have been replaced while this waited.
    if (licence.keyHash !== hashKey(key)) return { problem: "unknown-key" };
    if (licence.app !== app.slug) return { problem: "other-app" };
    if (licence.isRevoked) return { problem: "revoked" };
    if (licence.expiresAt <= now) return { problem: "expired", endedAt: seconds(licence.expiresAt) };
    await noteVersion(app.slug, device, version, now, db);
    if (licence.activations.some((a) => a.device === device)) {
      await db.activation.update({ where: { licenceId_device: { licenceId: licence.id, device } }, data: { lastSeen: now, appVersion: version } });
    } else {
      if (licence.activations.length >= licence.maxDevices) return { problem: "too-many-devices" };
      // A year back is all that counts, so no more is kept.
      await db.move.deleteMany({ where: { licenceId: licence.id, at: { lte: new Date(now.getTime() - 365 * DAY) } } });
      const lately = await db.move.findMany({ where: { licenceId: licence.id }, select: { device: true } });
      if (!lately.some((m) => m.device === device)) {
        if (lately.length >= licence.maxDevices + MOVES) return { problem: "too-many-moves" };
        await db.move.create({ data: { licenceId: licence.id, device, at: now } });
      }
      await db.activation.create({ data: { licenceId: licence.id, device, appVersion: version, firstSeen: now, lastSeen: now } });
    }
    const until = seconds(licence.expiresAt);
    const refresh = Math.min(until, seconds(new Date(now.getTime() + OFFLINE_DAYS * DAY)));
    // Only while renewal is on, so the app need not warn that the licence ends.
    const renews = licence.renewal === "active" && licence.renewsAt ? { renews: seconds(licence.renewsAt) } : {};
    return { kind: "licence", pass: seal({ v: 1, app: app.slug, device, kind: "licence", until, refresh, issued: seconds(now), nonce, key: licence.keyEnd, ...renews }) };
  });
}

/** Frees this computer's place, to use the licence on another. */
export async function release(app: AppInfo, device: string, key: string): Promise<boolean> {
  const { count } = await prisma.activation.deleteMany({ where: { device, licence: { keyHash: hashKey(key), app: app.slug } } });
  return count > 0;
}

export interface Order {
  app: string;
  email: string;
  name?: string;
  days?: number;
  maxDevices?: number;
  /** Of the payment. The same one again changes nothing. */
  reference?: string;
  note?: string;
}

/**
 * Makes a licence for one app. The key is only ever known here: send it to the customer now.
 * A payment provider's webhook calls this, and `renew` for the next years.
 */
export async function issue(order: Order, now = new Date()): Promise<{ id: string; key: string | null }> {
  const known = findLicenceApp(order.app);
  if (!known) throw new Error("There is no such app");
  const app = await withTerms(known);
  const withReference = () => prisma.licence.findUnique({ where: { reference: order.reference }, select: { id: true } });
  if (order.reference) {
    const old = await withReference();
    if (old) return { id: old.id, key: null };
  }
  const key = makeKey(app.keyPrefix);
  const data = {
    app: app.slug,
    keyHash: hashKey(key),
    keyEnd: tidyKey(key).slice(-5),
    email: order.email,
    name: order.name ?? "",
    expiresAt: new Date(now.getTime() + (order.days ?? app.licenceDays) * DAY),
    maxDevices: order.maxDevices ?? app.maxDevices,
    reference: order.reference,
    note: order.note ?? "",
  };
  try {
    const licence = await prisma.licence.create({ data });
    return { id: licence.id, key };
  } catch (err) {
    // Another call with this reference made it in the meantime.
    if (!order.reference || !(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    const old = await withReference();
    if (!old) throw err;
    return { id: old.id, key: null };
  }
}

/** Another year from the day it ends, or from today if that is past. */
export async function renew(id: string, days?: number, now = new Date()) {
  const licence = await prisma.licence.findUniqueOrThrow({ where: { id } });
  const from = Math.max(licence.expiresAt.getTime(), now.getTime());
  const app = findApp(licence.app), length = days ?? (app ? (await withTerms(app)).licenceDays : 365);
  return prisma.licence.update({ where: { id }, data: { expiresAt: new Date(from + length * DAY) } });
}

/** After a customer explained why they need more. */
export const resetMoves = (id: string) => prisma.move.deleteMany({ where: { licenceId: id } });

/** For a lost key. The old one stops working. */
export async function replaceKey(id: string, db: Prisma.TransactionClient = prisma): Promise<string> {
  const licence = await db.licence.findUniqueOrThrow({ where: { id } });
  const key = makeKey(findApp(licence.app)?.keyPrefix ?? "IZ");
  await db.licence.update({ where: { id }, data: { keyHash: hashKey(key), keyEnd: tidyKey(key).slice(-5) } });
  return key;
}
