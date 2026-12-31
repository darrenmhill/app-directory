import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdmin } from "@/lib/auth";
import { actOnPayment } from "@/lib/payments/admin";
import { mailKey } from "@/lib/payments/key-email";
import { stripeApi } from "@/lib/payments/stripe";

const change = z.object({ action: z.enum(["refund", "send-key"]) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  return actOnPayment(id, parsed.data.action, stripeApi(), mailKey);
}
