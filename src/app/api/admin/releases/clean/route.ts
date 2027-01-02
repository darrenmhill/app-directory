import { NextRequest, NextResponse } from "next/server";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { removeOldReleases } from "@/lib/releases";

/** Removes the versions of an app that nobody is given any more. */
export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const app = findLicenceApp((await request.json().catch(() => null))?.app);
  if (!app) return NextResponse.json({ error: "There is no such app." }, { status: 400 });
  return NextResponse.json({ removed: await removeOldReleases(app) });
}
