import { NextResponse } from "next/server";
import { licenceApps } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { newestRelease } from "@/lib/releases";

/** The apps that nobody can download now. */
export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const all = await Promise.all(licenceApps().map(async ({ slug, name }) => ({ slug, name, has: !!(await newestRelease(slug)) })));
  return NextResponse.json(all.filter((a) => !a.has).map(({ slug, name }) => ({ slug, name })));
}
