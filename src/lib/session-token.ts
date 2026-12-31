import { createHmac, randomBytes, timingSafeEqual } from "crypto";

// Logged-out sessions, by nonce, kept until they would have expired anyway.
// They're in memory, so a restart forgets them, but the signed expiry still
// limits how long a copied cookie can work. On globalThis because Next.js can
// load this module separately for each route.
const globalForSessions = globalThis as unknown as { revokedSessions?: Map<string, number> };
const revoked = (globalForSessions.revokedSessions ??= new Map());

function sign(payload: string, secret: string) {
  return createHmac("sha256", secret).update(`admin.${payload}`).digest("hex");
}

export function safeCompare(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
}

/** Token format: <expiry in ms>.<nonce>.<signature> */
export function createSessionToken(secret: string, maxAgeMs: number, now = Date.now()) {
  const payload = `${now + maxAgeMs}.${randomBytes(16).toString("hex")}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiry, nonce, signature] = parts;
  if (!safeCompare(signature, sign(`${expiry}.${nonce}`, secret))) return false;
  return Number(expiry) > now && !revoked.has(nonce);
}

export function revokeSessionToken(token: string, secret: string, now = Date.now()) {
  if (!verifySessionToken(token, secret, now)) return;
  for (const [nonce, expiry] of revoked) {
    if (expiry <= now) revoked.delete(nonce);
  }
  const [expiry, nonce] = token.split(".");
  revoked.set(nonce, Number(expiry));
}
