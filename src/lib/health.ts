import { prisma } from "@/lib/prisma";
import { publicKey, signingKey, TRUSTED_KEY } from "@/lib/licensing/pass";
import { sendEmail } from "@/lib/mail";
import { SlidingLimit } from "@/lib/sliding-limit";

export interface Health { ok: boolean; database: string; licences: string }

/** What a working page doesn't show. Railway puts no version online that isn't ok. */
export async function health(secret = process.env.LICENCE_PRIVATE_KEY, trusted = process.env.LICENCE_PUBLIC_KEY || TRUSTED_KEY): Promise<Health> {
  const database = await prisma.licence.count().then(() => "ok", () => "no answer");
  let licences = "ok";
  if (!secret) licences = "missing";
  else {
    try {
      if (publicKey(signingKey(secret)) !== trusted) licences = "not the one the apps trust";
    } catch {
      licences = "broken";
    }
  }
  return { ok: database === "ok" && licences === "ok", database, licences };
}

const seldom = new SlidingLimit(1, 6 * 3600_000);
/** Tells us by email, at most every six hours. */
export function reportTrouble(what: string, error: unknown) {
  const why = error instanceof Error ? error.message : String(error);
  console.error(`[TROUBLE] ${what}:`, why);
  if (!seldom.allow(what)) return;
  sendEmail(({ from, to }) => ({
    from: { name: "Inzite apps", address: from }, to, subject: `${what} on apps.inzite.com`,
    text: `${what}. Customers may not be able to start a trial or use their licence.\n\n${why.slice(0, 500)}\n\nhttps://apps.inzite.com/api/health shows what works. The Railway logs have more.`,
  })).catch((e) => console.error("[TROUBLE] Not emailed:", e instanceof Error ? e.message : e));
}
