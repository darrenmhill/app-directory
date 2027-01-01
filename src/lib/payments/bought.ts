// Shows a buyer their key in the browser they bought it with, in case the email doesn't arrive.
// The browser keeps a secret and Stripe its hash, which comes back with the subscription.
import { randomBytes } from "crypto";
import { DELIVER_HOURS, hashToken } from "../licensing/key-link";
import { prisma } from "../prisma";

/** "__Host-" makes browsers refuse one that isn't from this very address, over https. */
export const BOUGHT_COOKIE = "__Host-bought";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const isToken = (value: unknown): value is string => typeof value === "string" && TOKEN.test(value);

/** The browser's secret, kept while it has bought nothing: with two tabs open, either may be the one that pays. */
export async function boughtToken(request: Request): Promise<string> {
  const found = request.headers.get("cookie")?.split(/; */).find((c) => c.startsWith(`${BOUGHT_COOKIE}=`))?.slice(BOUGHT_COOKIE.length + 1);
  const isFree = isToken(found) && !(await prisma.keyLink.count({ where: { tokenHash: hashToken(found) } }));
  return isFree ? found : randomBytes(32).toString("base64url");
}

/** Lax, so that the browser sends it when Stripe brings the buyer back. */
export const boughtCookie = (token: string) => `${BOUGHT_COOKIE}=${token}; Max-Age=${DELIVER_HOURS * 3600}; Path=/; HttpOnly; Secure; SameSite=Lax`;
