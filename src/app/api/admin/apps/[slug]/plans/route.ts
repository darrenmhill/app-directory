import { NextRequest, NextResponse } from "next/server";
import { findPlanApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { createPlan, plansOf, savePlanSettings } from "@/lib/plans/admin";

type Context = { params: Promise<{ slug: string }> };

/** The plan app asked about, or the answer that refuses. */
async function appOf({ params }: Context) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return findPlanApp((await params).slug) ?? NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function GET(_request: NextRequest, context: Context) {
  const app = await appOf(context);
  return app instanceof Response ? app : NextResponse.json(await plansOf(app));
}

/** The app's settings. */
export async function PUT(request: NextRequest, context: Context) {
  const app = await appOf(context);
  return app instanceof Response ? app : savePlanSettings(app, await request.json().catch(() => null));
}

/** A new plan. */
export async function POST(request: NextRequest, context: Context) {
  const app = await appOf(context);
  return app instanceof Response ? app : createPlan(app, await request.json().catch(() => null));
}
