// Lets a partner give Stripe their bank details from their own page. The site keeps only the
// id of the account that Stripe makes for them.
import type { Partner } from "@/generated/prisma/client";
import { z } from "zod";
import { appUrl, apps } from "../apps";
import { prisma } from "../prisma";
import { readCapped } from "../read-json";
import type { SlidingLimit } from "../sliding-limit";
import { COUNTRIES } from "./country";
import { partnerByToken } from "./partners";
import type { StripeApi } from "./stripe";

export const PAYEE_COUNTRIES = [...COUNTRIES.filter((c) => c.code !== "OTHER"), { code: "AU", name: "Australia" }, { code: "CA", name: "Canada" }, { code: "US", name: "United States" }];

const details = z.object({
  email: z.string().trim().pipe(z.email().max(200)),
  country: z.string().refine((code) => PAYEE_COUNTRIES.some((c) => c.code === code)),
  kind: z.enum(["person", "company"]),
});

export type PayeeState = "none" | "started" | "ready";

/** How far the partner has got. Asks Stripe only until it is ready, and never fails. */
export async function refreshPayee(partner: Partner, api: StripeApi | null): Promise<PayeeState> {
  if (!partner.stripePayeeId) return "none";
  if (partner.isPayeeReady) return "ready";
  try {
    if (!api || !(await api.isPayeeReady(partner.stripePayeeId))) return "started";
    // Not if the admin has just let them start again.
    await prisma.partner.updateMany({ where: { id: partner.id, stripePayeeId: partner.stripePayeeId }, data: { isPayeeReady: true } });
    return "ready";
  } catch (err) {
    console.error(`[Partner] Stripe didn't say whether ${partner.code} can be paid:`, err instanceof Error ? err.message : err);
    return "started";
  }
}

/** Takes the form on the partner's page and sends them on to Stripe's, or back with the problem. */
export async function startPayoutSetup(request: Request, token: string, api: StripeApi | null, limit: SlidingLimit): Promise<Response> {
  const seeOther = (url: string) => new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  const partner = await partnerByToken(token);
  if (!partner) return new Response(null, { status: 404 });
  const page = `${new URL(appUrl(apps.inziteaudio)).origin}/partner/${token}`;
  const back = (problem: string) => seeOther(`${page}?payout=${problem}`);
  if (!api) return back("unavailable");
  if (!limit.allow(partner.id)) return back("busy");

  // The page's address is all that protects it, so it must never redirect money once that is set up.
  if ((await refreshPayee(partner, api)) === "ready") return seeOther(page);
  try {
    let account = partner.stripePayeeId;
    if (!account) {
      const parsed = details.safeParse(Object.fromEntries(new URLSearchParams((await readCapped(request, 2048))?.toString("utf8") ?? "")));
      if (!parsed.success) return back("details");
      const { email, country, kind } = parsed.data;
      const made = await api.newPayee({ partnerId: partner.id, name: partner.name, email, country, isCompany: kind === "company" });
      // With two clicks at once, both go on with the first account.
      await prisma.partner.updateMany({ where: { id: partner.id, stripePayeeId: null }, data: { stripePayeeId: made } });
      account = (await prisma.partner.findUniqueOrThrow({ where: { id: partner.id } })).stripePayeeId ?? made;
    }
    return seeOther(await api.payeeForm(account, page));
  } catch (err) {
    console.error(`[Partner] No payout form for ${partner.code}:`, err instanceof Error ? err.message : err);
    return back("unavailable");
  }
}
