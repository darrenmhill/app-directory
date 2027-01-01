import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp, licenceApps } from "@/lib/apps";
import { lengthenTrials, setTerms, withTerms } from "@/lib/apps/terms";
import { verifyAdmin } from "@/lib/auth";
import { recurringFor } from "@/lib/payments/interval";

const change = z.object({
  app: z.string().refine((a) => !!findLicenceApp(a)),
  pricePence: z.number().int().min(0).max(1_000_000).nullable(),
  trialDays: z.number().int().min(1).max(365),
  licenceDays: z.number().int().min(1).max(3660),
  maxDevices: z.number().int().min(1).max(50),
  alsoRunningTrials: z.boolean().default(false),
});

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await Promise.all(licenceApps().map(withTerms)));
}

export async function PUT(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the numbers." }, { status: 400 });
  const { app, alsoRunningTrials, ...terms } = parsed.data;
  if (terms.pricePence !== null && recurringFor(terms.licenceDays) === null) {
    return NextResponse.json({ error: "For an app on sale, a licence must last 1 to 365 days, or exactly a year." }, { status: 400 });
  }
  await setTerms(app, terms);
  return NextResponse.json({ ok: true, longerTrials: alsoRunningTrials ? await lengthenTrials(app, terms.trialDays) : null });
}
