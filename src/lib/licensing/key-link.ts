import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { findApp } from "@/lib/apps";
import { replaceKey } from ".";

/** How long each kind of link works. */
export const DELIVER_HOURS = 72, LOST_HOURS = 1;
type Purpose = "deliver" | "lost";

const IV = 12, TAG = 16;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** No link can carry a key until KEY_LINK_SECRET is put right. */
export class LinkSecretError extends Error {}

function secret(): Buffer {
  const value = process.env.KEY_LINK_SECRET;
  if (!value) throw new LinkSecretError("KEY_LINK_SECRET is not set");
  // Buffer.from skips what it can't read, so look first.
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(value)) throw new LinkSecretError("KEY_LINK_SECRET must be 32 bytes in base64");
  return Buffer.from(value, "base64");
}

export function hasLinkSecret(): boolean {
  try {
    return secret().length > 0;
  } catch {
    return false;
  }
}

/** Encrypts a key so that it opens only as part of this link. */
export function sealKey(key: string, linkId: string): string {
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv, { authTagLength: TAG }).setAAD(Buffer.from(linkId));
  const text = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64url");
}

export function openKey(sealed: string, linkId: string): string {
  const bytes = Buffer.from(sealed, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", secret(), bytes.subarray(0, IV), { authTagLength: TAG })
    .setAAD(Buffer.from(linkId))
    .setAuthTag(bytes.subarray(IV, IV + TAG));
  return Buffer.concat([decipher.update(bytes.subarray(IV + TAG)), decipher.final()]).toString("utf8");
}

/** Makes a link and returns its token, which is only known here: put it in the email now. */
export async function makeLink(licenceId: string, purpose: Purpose, key?: string, now = new Date(), db: Prisma.TransactionClient = prisma, token = randomBytes(32).toString("base64url")): Promise<string> {
  await storeLink(licenceId, purpose, hashToken(token), key, now, db);
  return token;
}

/** Lets a token that is known here only by its hash show the key. */
export async function storeLink(licenceId: string, purpose: Purpose, tokenHash: string, key?: string, now = new Date(), db: Prisma.TransactionClient = prisma): Promise<void> {
  const id = randomUUID();
  let keyCipher: string | null = null;
  if (purpose === "deliver") {
    if (!key) throw new Error("A delivery link needs the key");
    keyCipher = sealKey(key, id);
  }
  const hours = purpose === "deliver" ? DELIVER_HOURS : LOST_HOURS;
  await db.keyLink.create({
    data: { id, licenceId, purpose, keyCipher, tokenHash, expiresAt: new Date(now.getTime() + hours * 3600_000) },
  });
}

export type LinkView = { state: "ready"; purpose: Purpose; appName: string; keyEnd: string } | { state: "gone" };

/** What the link is for. Changes nothing, as mail scanners open links. */
export async function viewLink(token: string, now = new Date()): Promise<LinkView> {
  const link = await prisma.keyLink.findUnique({ where: { tokenHash: hashToken(token) }, include: { licence: true } });
  if (!link || link.usedAt || link.expiresAt <= now || link.licence.isRevoked) return { state: "gone" };
  const { app, keyEnd } = link.licence;
  return { state: "ready", purpose: link.purpose as Purpose, appName: findApp(app)?.name ?? app, keyEnd };
}

/** The same for the browser that bought: "waiting" until Stripe has told of the payment. */
export async function viewPurchase(token: string, now = new Date()): Promise<LinkView | { state: "waiting" }> {
  const isKnown = await prisma.keyLink.count({ where: { tokenHash: hashToken(token) } });
  return isKnown ? viewLink(token, now) : { state: "waiting" };
}

/** Holds the licence until the transaction ends, so that nothing else changes it meanwhile. */
async function lockLicence(db: Prisma.TransactionClient, id: string) {
  await db.$queryRaw(Prisma.sql`SELECT "id" FROM "Licence" WHERE "id" = ${id} FOR UPDATE`);
  return db.licence.findUniqueOrThrow({ where: { id } });
}

async function reissueIn(db: Prisma.TransactionClient, licenceId: string, now: Date): Promise<{ key: string; oldKeyEnd: string }> {
  const { keyEnd } = await lockLicence(db, licenceId);
  const key = await replaceKey(licenceId, db);
  await db.activation.deleteMany({ where: { licenceId } });
  // Earlier links are for the old key, or could replace this one.
  await db.keyLink.updateMany({ where: { licenceId, usedAt: null }, data: { usedAt: now, keyCipher: null } });
  return { key, oldKeyEnd: keyEnd };
}

/**
 * A new key. The old one stops working, as do earlier links, and every computer loses its place.
 * `withLink` makes the new key's delivery link too: if that fails, the old key stays.
 */
export async function reissue(licenceId: string, now = new Date(), withLink = false): Promise<{ key: string; oldKeyEnd: string; token: string | null }> {
  return prisma.$transaction(async (db) => {
    const made = await reissueIn(db, licenceId, now);
    return { ...made, token: withLink ? await makeLink(licenceId, "deliver", made.key, now, db) : null };
  });
}

/**
 * Uses the link up and gives the key to show. Null if it is gone.
 * All in one transaction, so that a link that fails can be tried again.
 */
export async function spendLink(token: string, now = new Date()): Promise<{ key: string; licenceId: string; oldKeyEnd: string | null } | null> {
  const tokenHash = hashToken(token);
  return prisma.$transaction(async (db) => {
    const link = await db.keyLink.findUnique({ where: { tokenHash } });
    if (!link || (await lockLicence(db, link.licenceId)).isRevoked) return null;
    const { count } = await db.keyLink.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (count !== 1) return null;
    const { licenceId } = link;
    if (link.purpose === "lost") return { licenceId, ...(await reissueIn(db, licenceId, now)) };
    if (!link.keyCipher) return null;
    const key = openKey(link.keyCipher, link.id);
    await db.keyLink.update({ where: { id: link.id }, data: { keyCipher: null } });
    return { key, licenceId, oldKeyEnd: null };
  });
}
