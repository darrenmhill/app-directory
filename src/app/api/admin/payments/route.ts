import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { listPayments, STATUSES } from "@/lib/payments/admin";

const filters = z.object({
  app: z.string().refine((a) => a === "" || !!findApp(a)).default(""),
  status: z.enum(["", ...STATUSES]).default(""),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export async function GET(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = filters.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  return NextResponse.json(await listPayments(parsed.data));
}
