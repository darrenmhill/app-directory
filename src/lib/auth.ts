import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { createSessionToken, readSessionToken, safeCompare } from "./session-token";

// Only this exact address can set a cookie whose name starts with __Host-, and only over HTTPS. src/middleware.ts has the name too.
export const COOKIE_NAME = process.env.NODE_ENV === "production" ? "__Host-admin_session" : "admin_session";
const COOKIE_MAX_AGE = 60 * 60 * 24; // 24 hours

/** What sessions are signed with. The password is part of it, so that changing it ends them all. */
export function getSecret(): string {
  const secret = process.env.COOKIE_SECRET;
  if (!secret) throw new Error("COOKIE_SECRET environment variable is required");
  return process.env.ADMIN_PASSWORD ? `${secret}.${process.env.ADMIN_PASSWORD}` : secret;
}

const same = (a: string, b: string) => safeCompare(Buffer.from(a).toString("base64"), Buffer.from(b).toString("base64"));

/** Nothing here waits, so that tries can be counted one by one. */
export function isAdminPassword(username: string, password: string): boolean {
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD environment variables are required");
  const isName = same(username, ADMIN_USERNAME), isPassword = same(password, ADMIN_PASSWORD);
  return isName && isPassword;
}

export async function startSession() {
  (await cookies()).set(COOKIE_NAME, createSessionToken(getSecret(), COOKIE_MAX_AGE * 1000), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });
}

export async function verifyAdmin(): Promise<boolean> {
  const token = (await cookies()).get(COOKIE_NAME)?.value, session = token ? readSessionToken(token, getSecret()) : null;
  if (!session) return false;
  const [signIn, ended] = await Promise.all([prisma.adminSignIn.findUnique({ where: { id: "admin" }, select: { sessionsFrom: true } }), prisma.adminEndedSession.count({ where: { nonce: session.nonce } })]);
  return !ended && session.expiry - COOKIE_MAX_AGE * 1000 >= (signIn?.sessionsFrom?.getTime() ?? 0);
}

export async function logout() {
  const jar = await cookies(), token = jar.get(COOKIE_NAME)?.value, session = token ? readSessionToken(token, getSecret()) : null;
  if (session) {
    // Kept until it would have expired anyway, so that a copied cookie is no use, also after a restart.
    await prisma.adminEndedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await prisma.adminEndedSession.createMany({ data: { nonce: session.nonce, expiresAt: new Date(session.expiry) }, skipDuplicates: true });
  }
  jar.set(COOKIE_NAME, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: 0, path: "/" });
}
