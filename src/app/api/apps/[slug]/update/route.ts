import { NextRequest, NextResponse } from "next/server";
import { mayUpdate } from "@/lib/licensing/updates";
import { newestRelease } from "@/lib/releases";
import { findLicenceApp } from "@/lib/apps";

/**
 * What the newest version is for this computer: later ones than `lastOpenBuild` need a running
 * trial or licence, and without one `needsLicence` says that there is more. The app compares and checks the signature of the manifest.
 * The notes written in the admin panel are not signed; the app shows them only for the same build.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const app = findLicenceApp((await params).slug);
  const latest = app && (await newestRelease(app.slug));
  const needsLicence = !!latest && latest.build > app.lastOpenBuild && !(await mayUpdate(app.slug, request.headers.get("authorization")));
  const newest = needsLicence ? await newestRelease(app.slug, app.lastOpenBuild) : latest;
  return NextResponse.json(
    { manifest: newest?.manifest ?? null, build: newest?.build ?? null, notes: newest?.customNotes || null, needsLicence },
    { headers: { "Cache-Control": "no-store" } },
  );
}
