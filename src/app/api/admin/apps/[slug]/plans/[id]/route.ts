import { NextRequest, NextResponse } from "next/server";
import { findPlanApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { stripeApi } from "@/lib/payments/stripe";
import { savePlan } from "@/lib/plans/admin";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug, id } = await params;
  const app = findPlanApp(slug);
  if (!app) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return savePlan(app, id, await request.json().catch(() => null), stripeApi());
}
