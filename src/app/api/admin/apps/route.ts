import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp, licenceApps, RENEWAL_PRICES } from "@/lib/apps";
import { lengthenTrials, setTerms, withTerms } from "@/lib/apps/terms";
import { verifyAdmin } from "@/lib/auth";
import { recurringFor } from "@/lib/payments/interval";
import { canRise, effectOf } from "@/lib/payments/renewal-price";

const change = z.object({
  app: z.string().refine((a) => !!findLicenceApp(a)),
  pricePence: z.number().int().min(0).max(1_000_000).nullable(),
  trialDays: z.number().int().min(1).max(365),
  licenceDays: z.number().int().min(1).max(3660),
  maxDevices: z.number().int().min(1).max(50),
  // Left out by a page that was open before this setting existed: it stays as it is.
  renewalPrice: z.enum(RENEWAL_PRICES).optional(),
  alsoRunningTrials: z.boolean().default(false),
  isConfirmed: z.boolean().default(false),
});

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await Promise.all(licenceApps().map(withTerms)));
}

export async function PUT(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the numbers." }, { status: 400 });
  const { app, alsoRunningTrials, isConfirmed, ...terms } = parsed.data;
  const before = await withTerms(findLicenceApp(app)!), renewalPrice = terms.renewalPrice ?? before.renewalPrice;
  if (terms.pricePence !== null && recurringFor(terms.licenceDays) === null) {
    return NextResponse.json({ error: "For an app on sale, a licence must last 1 to 365 days, or exactly a year." }, { status: 400 });
  }
  if (renewalPrice === "current" && !canRise(terms.licenceDays)) {
    return NextResponse.json({ error: "Licences this short can’t renew at the current price: there isn’t time for the email 30 days before a rise. Choose another renewal price." }, { status: 400 });
  }
  const isNewPrice = renewalPrice !== before.renewalPrice || terms.pricePence !== before.pricePence || terms.licenceDays !== before.licenceDays;
  if (!isConfirmed && isNewPrice) {
    const effect = await effectOf(app, { ...terms, renewalPrice });
    if (renewalPrice !== before.renewalPrice || effect.up || effect.down) return NextResponse.json({ confirm: effect });
  }
  await setTerms(app, terms);
  return NextResponse.json({ ok: true, longerTrials: alsoRunningTrials ? await lengthenTrials(app, terms.trialDays) : null });
}
