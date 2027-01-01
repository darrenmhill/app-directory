import { createHmac, randomBytes, timingSafeEqual } from "crypto";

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

/** What a good token says, or null. Whether its session was ended is for `verifyAdmin` to know. */
export function readSessionToken(token: string, secret: string, now = Date.now()): { expiry: number; nonce: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [expiry, nonce, signature] = parts;
  if (!safeCompare(signature, sign(`${expiry}.${nonce}`, secret))) return null;
  return Number(expiry) > now ? { expiry: Number(expiry), nonce } : null;
}
