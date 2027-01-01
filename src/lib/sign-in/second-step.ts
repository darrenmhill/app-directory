// The second step of the admin's sign-in, off until it is switched on in Admin → Security. On, the
// password needs a code from an authenticator app or a recovery code; a passkey is enough by itself.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { prisma } from "../prisma";
import { newTotpSecret, toBase32, verifyTotp } from "./totp";

const ID = "admin", RECOVERY_CODES = 10;
const row = () => prisma.adminSignIn.findUnique({ where: { id: ID } });
const write = (data: Parameters<typeof prisma.adminSignIn.update>[0]["data"] & object) => prisma.adminSignIn.update({ where: { id: ID }, data });
/** Not the one sessions are signed with, which changes with the password. */
function cookieSecret(): string {
  if (!process.env.COOKIE_SECRET) throw new Error("COOKIE_SECRET environment variable is required");
  return process.env.COOKIE_SECRET;
}

// The secret must be read back to check a code, so it is encrypted and not hashed.
const key = () => Buffer.from(hkdfSync("sha256", cookieSecret(), "", "admin authenticator secret", 32));
function seal(text: string): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  return Buffer.concat([iv, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}
function open(sealed: string): string {
  const all = Buffer.from(sealed, "base64"), decipher = createDecipheriv("aes-256-gcm", key(), all.subarray(0, 12));
  decipher.setAuthTag(all.subarray(-16));
  return Buffer.concat([decipher.update(all.subarray(12, -16)), decipher.final()]).toString("utf8");
}

/** Whether the password alone isn't enough. ADMIN_TWO_STEP=off on the server is the way back in when all else is lost. */
export async function isTwoStep(): Promise<boolean> {
  return process.env.ADMIN_TWO_STEP !== "off" && ((await row())?.isOn ?? false);
}

export async function signInSettings() {
  const [found, passkeys] = await Promise.all([row(), prisma.adminPasskey.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true, createdAt: true, lastUsedAt: true } })]);
  return { isOn: found?.isOn ?? false, isOverridden: process.env.ADMIN_TWO_STEP === "off", hasApp: found?.isTotpReady ?? false, recoveryLeft: found?.recoveryCodes.length ?? 0, passkeys };
}

/** A secret for an authenticator app, which counts once a code from it was seen. Null when there is one already. */
export async function startApp(): Promise<string | null> {
  if ((await row())?.isTotpReady) return null;
  const secret = newTotpSecret(), data = { totpSecret: seal(secret), totpStep: 0 };
  await prisma.adminSignIn.upsert({ where: { id: ID }, create: { id: ID, ...data }, update: data });
  return secret;
}

async function spendAppCode(code: string, isTotpReady: boolean): Promise<boolean> {
  const found = await row();
  if (!found?.totpSecret || found.isTotpReady !== isTotpReady) return false;
  let secret: string;
  try {
    secret = open(found.totpSecret);
  } catch {
    console.error("[SECURITY] The authenticator app's secret can't be read: COOKIE_SECRET has changed. Sign in with a passkey, or set ADMIN_TWO_STEP to off, then set the app up again.");
    return false;
  }
  const step = verifyTotp(secret, code, Date.now(), found.totpStep);
  // Only one of two at once moves it on.
  return step !== null && (await prisma.adminSignIn.updateMany({ where: { id: ID, totpStep: { lt: step } }, data: { totpStep: step, isTotpReady: true } })).count === 1;
}
export const finishApp = (code: string) => spendAppCode(code, false);

const hashRecovery = (code: string) => createHmac("sha256", cookieSecret()).update(`admin-recovery.${code.toUpperCase().replace(/[^A-Z2-7]/g, "")}`).digest("hex");
async function newRecoveryCodes(): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => toBase32(randomBytes(10)).slice(0, 10).replace(/^(.{5})/, "$1-"));
  await write({ recoveryCodes: codes.map(hashRecovery) });
  return codes;
}

/** A code from the app or a recovery code. Neither works twice. */
export async function spendCode(code: string): Promise<boolean> {
  if (/^[\d\s]*$/.test(code)) return spendAppCode(code, true);
  const hash = hashRecovery(code);
  return (await prisma.$executeRaw`UPDATE "AdminSignIn" SET "recoveryCodes" = array_remove("recoveryCodes", ${hash}) WHERE "id" = ${ID} AND ${hash} = ANY("recoveryCodes")`) === 1;
}

/** Switches it on and answers new recovery codes, or null while there is nothing to sign in with. */
export async function switchOn(): Promise<string[] | null> {
  const { hasApp, passkeys } = await signInSettings();
  if (!hasApp && !passkeys.length) return null;
  await prisma.adminSignIn.upsert({ where: { id: ID }, create: { id: ID }, update: {} });
  const codes = await newRecoveryCodes();
  await write({ isOn: true });
  return codes;
}
export const switchOff = () => prisma.adminSignIn.updateMany({ where: { id: ID }, data: { isOn: false, recoveryCodes: [] } });
export async function replaceRecoveryCodes(): Promise<string[] | null> {
  return (await row())?.isOn ? newRecoveryCodes() : null;
}

/** False when it is the last way to do the second step while that is on. */
export async function removeMethod(passkeyId: string | null): Promise<boolean> {
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT "id" FROM "AdminSignIn" WHERE "id" = ${ID} FOR UPDATE`;
    const found = await db.adminSignIn.findUnique({ where: { id: ID } });
    if (found?.isOn && Number(found.isTotpReady) + (await db.adminPasskey.count()) <= 1) return false;
    if (passkeyId) await db.adminPasskey.deleteMany({ where: { id: passkeyId } });
    else await db.adminSignIn.updateMany({ where: { id: ID }, data: { totpSecret: null, isTotpReady: false, totpStep: 0 } });
    return true;
  });
}

export async function endAllSessions() {
  const sessionsFrom = new Date();
  await prisma.adminSignIn.upsert({ where: { id: ID }, create: { id: ID, sessionsFrom }, update: { sessionsFrom } });
}
