import { findLicenceApp } from "@/lib/apps";
import { getClientKey } from "@/lib/client-ip";
import { addDownloader, downloaderSchema } from "@/lib/downloaders";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";

const HOUR = 3600_000;
const perVisitor = new SlidingLimit(5, HOUR), everyone = new SlidingLimit(300, HOUR);

/** What someone chose to say about themselves as their download starts. The download doesn't wait for this. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const app = findLicenceApp((await params).slug);
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });
  const read = await readJson(request, 4096);
  if (!read.ok) return Response.json({ error: "Invalid request" }, { status: read.status });
  const parsed = downloaderSchema.safeParse(read.body);
  if (!parsed.success) return Response.json({ error: "Check your name and email address." }, { status: 400 });
  // People can't see this field, so only robots fill it in.
  if ((read.body as { website?: unknown }).website) return Response.json({ ok: true });
  if (!perVisitor.allow(getClientKey(request)) || !everyone.allow("all")) return Response.json({ error: "Too many" }, { status: 429 });
  await addDownloader(app.slug, parsed.data);
  return Response.json({ ok: true });
}
