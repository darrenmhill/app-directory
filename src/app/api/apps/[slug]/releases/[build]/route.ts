import { NextRequest } from "next/server";
import { findLicenceApp } from "@/lib/apps";
import { updateRights } from "@/lib/licensing/updates";
import { releaseFile, tooManyDownloads } from "@/lib/releases";

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; build: string }> }) {
  const { slug, build } = await params;
  if (!/^\d{1,9}$/.test(build)) return new Response("There is no such download.", { status: 404 });
  const app = findLicenceApp(slug);
  const { mayUpdate, getsBetas } = app ? await updateRights(app.slug, request.headers.get("authorization")) : { mayUpdate: false, getsBetas: false };
  if (app && Number(build) > app.lastOpenBuild && !mayUpdate) return new Response("Updates come with a running trial or licence.", { status: 403 });
  return tooManyDownloads(request) ?? releaseFile(slug, Number(build), request, getsBetas);
}
