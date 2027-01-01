import { NextRequest, NextResponse } from "next/server";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { isFromAnotherSite } from "@/lib/same-site";
import { prisma } from "@/lib/prisma";
import { addRelease, MOST_BYTES } from "@/lib/releases";

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await prisma.release.findMany({ omit: { disk: true, archive: true, manifest: true }, orderBy: [{ app: "asc" }, { build: "desc" }] }));
}

export async function POST(request: NextRequest) {
  if (isFromAnotherSite(request)) return NextResponse.json({ error: "CSRF validation failed" }, { status: 403 });
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const app = findLicenceApp(form?.get("app")), disk = form?.get("disk"), update = form?.get("update");
  if (!app || !(disk instanceof File) || !(update instanceof File)) return NextResponse.json({ error: "Choose both files." }, { status: 400 });
  if (disk.size + update.size > MOST_BYTES) return NextResponse.json({ error: "Together they are too large, over 9 MB." }, { status: 400 });
  const added = await addRelease(app.slug, new Uint8Array(await disk.arrayBuffer()), new Uint8Array(await update.arrayBuffer()));
  return NextResponse.json(added, { status: "error" in added ? 400 : 200 });
}
