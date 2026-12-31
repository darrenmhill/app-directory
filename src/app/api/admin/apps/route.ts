import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apps, findApp } from "@/lib/apps";
import { setTerms, withTerms } from "@/lib/apps/terms";
import { verifyAdmin } from "@/lib/auth";

const change = z.object({
  app: z.string().refine((a) => !!findApp(a)),
  pricePence: z.number().int().min(0).max(1_000_000).nullable(),
  trialDays: z.number().int().min(1).max(365),
  licenceDays: z.number().int().min(1).max(3660),
  maxDevices: z.number().int().min(1).max(50),
});

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await Promise.all(Object.values(apps).map(withTerms)));
}

export async function PUT(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the numbers." }, { status: 400 });
  const { app, ...terms } = parsed.data;
  await setTerms(app, terms);
  return NextResponse.json({ ok: true });
}
