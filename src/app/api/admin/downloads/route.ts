import { NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { downloadCounts } from "@/lib/downloads";

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await downloadCounts(new Date()));
}
