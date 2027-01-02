import { NextRequest, NextResponse } from "next/server";
import { findApp, findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { isFromAnotherSite } from "@/lib/same-site";
import { prisma } from "@/lib/prisma";
import { addRelease, MOST_BYTES, oldReleases } from "@/lib/releases";

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [all, sizes] = await Promise.all([
    prisma.release.findMany({ omit: { disk: true, archive: true, manifest: true }, orderBy: [{ app: "asc" }, { build: "desc" }] }),
    prisma.$queryRaw<{ id: string; bytes: number }[]>`SELECT "id", octet_length("disk") + octet_length("archive") AS "bytes" FROM "Release"`,
  ]);
  const bytes = new Map(sizes.map((s) => [s.id, Number(s.bytes)]));
  const old = new Set([...new Set(all.map((r) => r.app))].flatMap((app) => oldReleases(all.filter((r) => r.app === app), findApp(app)?.lastOpenBuild ?? 0)).map((r) => r.id));
  return NextResponse.json(all.map((r) => ({ ...r, bytes: bytes.get(r.id) ?? 0, isOld: old.has(r.id) })));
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
