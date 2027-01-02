import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { hasAccepted } from "@/lib/apps/legal";
import { releaseFile, tooManyDownloads } from "@/lib/releases";

export const dynamic = "force-dynamic";

/** One address for good: always the newest version, for those who accepted the terms. */
export async function GET(request: Request) {
  const app = apps.inziteaudio;
  if (hasAccepted(request.url)) return tooManyDownloads(request) ?? releaseFile(app.slug, undefined, request);
  return new Response(null, { status: 303, headers: { Location: `${await basePath(app)}/terms`, "Cache-Control": "no-store" } });
}
