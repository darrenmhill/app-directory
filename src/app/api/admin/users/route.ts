import { NextRequest, NextResponse } from "next/server";
import { licenceApps } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { users } from "@/lib/licensing/versions";
import { newestRelease } from "@/lib/releases";

export async function GET(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const app = request.nextUrl.searchParams.get("app") || undefined;
  const newest = Object.fromEntries(await Promise.all(licenceApps().map(async ({ slug }) => [slug, (await newestRelease(slug))?.version ?? null])));
  return NextResponse.json({ newest, users: await users(app) });
}
