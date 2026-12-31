import { createHash } from "crypto";
import { z } from "zod";
import { apps, type AppInfo } from "@/lib/apps";
import { prisma } from "@/lib/prisma";

export const MOST_BYTES = 9 * 1024 * 1024;

const contents = z.object({
  app: z.string(), version: z.string().min(1).max(40), build: z.number().int().positive(), minimumSystem: z.string(),
  sha256: z.string(), size: z.number().int(), disk: z.string(), notes: z.string().max(5000),
});
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Keeps a new version, not yet shown to anyone. The .update file is one signed line and then
 * the archive. Only the app itself can judge the signature.
 */
export async function addRelease(app: string, disk: Uint8Array<ArrayBuffer>, update: Uint8Array<ArrayBuffer>): Promise<{ id: string } | { error: string }> {
  const end = update.indexOf(10), manifest = Buffer.from(update.subarray(0, Math.max(end, 0))).toString(), archive = update.slice(end + 1);
  let data: z.infer<typeof contents>;
  try {
    if (manifest.split(".").length !== 2) throw new Error();
    data = contents.parse(JSON.parse(Buffer.from(manifest.split(".")[0], "base64url").toString()));
  } catch {
    return { error: "This isn’t an update file made by scripts/release.sh." };
  }
  if (data.app !== app) return { error: `This update is for ${data.app}.` };
  if (data.size !== archive.length || data.sha256 !== hash(archive) || data.disk !== hash(disk)) return { error: "The two files don’t belong together." };
  if (await prisma.release.findUnique({ where: { app_build: { app, build: data.build } }, select: { id: true } })) return { error: `Build ${data.build} is here already.` };
  const { version, build, notes } = data;
  return prisma.release.create({ data: { app, version, build, notes, size: disk.length, disk, archive, manifest }, select: { id: true } });
}

/** The newest one that is out, without its files. */
export const newestRelease = (app: string) =>
  prisma.release.findFirst({ where: { app, isPublished: true }, orderBy: { build: "desc" }, omit: { disk: true, archive: true } });

/** The version people get now: the newest published release's, or the one the app was listed with. */
export async function currentVersion(app: AppInfo): Promise<string> {
  return (await newestRelease(app.slug))?.version ?? app.version;
}

/** The disk image of the newest version, or the archive of one version for an update. */
export async function releaseFile(app: string, build?: number): Promise<Response> {
  const isUpdate = build !== undefined;
  const found = await prisma.release.findFirst({ where: { app, build, isPublished: true }, orderBy: { build: "desc" }, omit: { disk: isUpdate, archive: !isUpdate } });
  if (!found) return new Response("There is no such download.", { status: 404 });
  await prisma.release.update({ where: { id: found.id }, data: { downloads: { increment: 1 } }, select: { id: true } });
  const file = isUpdate ? found.archive : found.disk;
  return new Response(file, {
    headers: {
      "Content-Type": isUpdate ? "application/zip" : "application/x-apple-diskimage",
      "Content-Length": String(file.length),
      "Content-Disposition": `attachment; filename="${apps[app]?.name ?? app}-${found.version.replace(/[^\w.-]/g, "")}.${isUpdate ? "zip" : "dmg"}"`,
      "Cache-Control": "no-store",
    },
  });
}
