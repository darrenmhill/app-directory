import { prisma } from "@/lib/prisma";
import { unseal } from "./pass";

/**
 * Whether the computer whose pass this is ("Bearer <pass>") has a trial or licence that runs,
 * and whether that licence gets betas.
 * The pass only proves which computer asks; what it may do now is read from the database.
 */
export async function updateRights(app: string, authorization: string | null, now = new Date()): Promise<{ mayUpdate: boolean; getsBetas: boolean }> {
  const text = /^Bearer ([\w.-]{1,2000})$/.exec(authorization ?? "")?.[1], pass = text && unseal(text);
  if (!pass || pass.app !== app) return { mayUpdate: false, getsBetas: false };
  const { device } = pass;
  const [trials, licences] = await Promise.all([
    prisma.trial.count({ where: { app, device, endsAt: { gt: now } } }),
    prisma.activation.findMany({ where: { device, licence: { app, isRevoked: false, expiresAt: { gt: now } } }, select: { licence: { select: { getsBetas: true } } } }),
  ]);
  return { mayUpdate: trials + licences.length > 0, getsBetas: licences.some((a) => a.licence.getsBetas) };
}
