import { NextRequest, NextResponse } from "next/server";
import { updateRights } from "@/lib/licensing/updates";
import { newestRelease } from "@/lib/releases";
import { findLicenceApp } from "@/lib/apps";

/**
 * What the newest version is for this computer: later ones than `lastOpenBuild` need a running
 * trial or licence, and without one `needsLicence` says that there is more. The app compares and checks the signature of the manifest.
 * The notes written in the admin panel are not signed; the app shows them only for the same build.
 * A beta says so in its notes, as every version of the app shows those, up to 1,000 characters.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const app = findLicenceApp((await params).slug);
  const { mayUpdate, getsBetas } = app ? await updateRights(app.slug, request.headers.get("authorization")) : { mayUpdate: false, getsBetas: false };
  const latest = app && (await newestRelease(app.slug, undefined, getsBetas));
  const needsLicence = !!latest && latest.build > app.lastOpenBuild && !mayUpdate;
  const newest = needsLicence ? await newestRelease(app.slug, app.lastOpenBuild) : latest;
  // Signed notes may begin with it, and stay as they are when the beta becomes the version for everyone.
  const plain = (newest?.customNotes || newest?.notes || "").replace(/^Beta version\.\s*/, "");
  const notes = newest?.isBeta ? `Beta version.\n${plain}`.slice(0, 1000).trim() : newest && (newest.customNotes || plain !== newest.notes) ? plain || null : null;
  return NextResponse.json(
    { manifest: newest?.manifest ?? null, build: newest?.build ?? null, notes, needsLicence },
    { headers: { "Cache-Control": "no-store" } },
  );
}
