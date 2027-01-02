import { createHash, createPublicKey, verify } from "crypto";
import { z } from "zod";
import { apps, type AppInfo } from "@/lib/apps";
import { getClientKey } from "@/lib/client-ip";
import { countDownload, isDownload } from "@/lib/downloads";
import { prisma } from "@/lib/prisma";
import { SlidingLimit } from "@/lib/sliding-limit";

export const MOST_BYTES = 9 * 1024 * 1024;

const contents = z.object({
  app: z.string(), version: z.string().min(1).max(40), build: z.number().int().positive(), minimumSystem: z.string(),
  sha256: z.string(), size: z.number().int(), disk: z.string(), notes: z.string().max(5000),
});
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The three numbers of a version like 1.2.3, or null for anything else. */
export function parseVersion(v: string): [number, number, number] | null {
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(v);
  return parts && [Number(parts[1]), Number(parts[2]), Number(parts[3])];
}

/** Negative, zero or positive as a is lower than, the same as or higher than b. Both must be valid. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a)!, y = parseVersion(b)!;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The highest version uploaded for an app, published or not. Older ones written differently don't count. */
async function highestVersion(app: string): Promise<string | undefined> {
  const stored = await prisma.release.findMany({ where: { app }, select: { version: true } });
  return stored.map((r) => r.version).filter((v) => parseVersion(v)).sort(compareVersions).pop();
}

/**
 * Whether the line was signed on the Mac that makes releases. The key that signs is never on this
 * server, so whoever gets into the admin area still can't give people another program.
 */
function isSigned(manifest: string, publicKey: string): boolean {
  const [contents, signature] = manifest.split("."), x = Buffer.from(publicKey, "base64").toString("base64url");
  return verify(null, Buffer.from(contents), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), Buffer.from(signature, "base64url"));
}

/**
 * Keeps a new version, not yet shown to anyone. The .update file is one signed line and then
 * the archive. The line also has the disk image's hash, so the signature is for both files.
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
  const key = apps[app]?.updateKey;
  if (!key || !isSigned(manifest, key)) return { error: "This update isn’t signed with the app’s own key." };
  if (data.size !== archive.length || data.sha256 !== hash(archive) || data.disk !== hash(disk)) return { error: "The two files don’t belong together." };
  if (!parseVersion(data.version)) return { error: "The version must be like 1.2.3." };
  const highest = await highestVersion(app);
  if (highest && compareVersions(data.version, highest) <= 0) return { error: `Version ${data.version} is not higher than ${highest}.` };
  if (await prisma.release.findUnique({ where: { app_build: { app, build: data.build } }, select: { id: true } })) return { error: `Build ${data.build} is here already.` };
  // The newest release is chosen by build, and the app never takes a lower one
  const latest = (await prisma.release.aggregate({ where: { app }, _max: { build: true } }))._max.build;
  if (latest !== null && data.build < latest) return { error: `Build ${data.build} is not higher than ${latest}.` };
  const { version, build, notes } = data;
  return prisma.release.create({ data: { app, version, build, notes, size: disk.length, disk, archive, manifest }, select: { id: true } });
}

/** Those that are out, and betas only for someone who gets them. */
const visible = (withBetas: boolean) => (withBetas ? { OR: [{ isPublished: true }, { isBeta: true }] } : { isPublished: true });

/** The newest one that is out, or the newest up to a build, without its files. */
export const newestRelease = (app: string, upTo?: number, withBetas = false) =>
  prisma.release.findFirst({ where: { app, ...visible(withBetas), build: { lte: upTo } }, orderBy: { build: "desc" }, omit: { disk: true, archive: true } });

/**
 * Those that nobody is given any more. Kept are the newest that is out, the newest that copies up to
 * `lastOpenBuild` get, the newest beta, and whatever was uploaded after the one that is out.
 */
export function oldReleases<R extends { build: number; isPublished: boolean; isBeta: boolean }>(all: R[], lastOpenBuild: number): R[] {
  const newest = (some: R[]) => Math.max(0, ...some.map((r) => r.build));
  const out = newest(all.filter((r) => r.isPublished)), open = newest(all.filter((r) => r.isPublished && r.build <= lastOpenBuild)), beta = newest(all.filter((r) => r.isBeta));
  return all.filter((r) => r.build !== open && (r.build < out || (r.isBeta && r.build < beta)));
}

/** Removes them, and gives their room in the database back. */
export async function removeOldReleases(app: AppInfo): Promise<number> {
  const all = await prisma.release.findMany({ where: { app: app.slug }, select: { id: true, build: true, isPublished: true, isBeta: true } });
  const old = oldReleases(all, app.lastOpenBuild);
  if (!old.length) return 0;
  // Only if nothing was published, withdrawn or offered in the meantime.
  const { count } = await prisma.release.deleteMany({ where: { OR: old.map(({ id, isPublished, isBeta }) => ({ id, isPublished, isBeta })) } });
  await giveBackRoom();
  return count;
}

/** PostgreSQL keeps the room of what was deleted until it is told to. Takes a second or two for so few rows. */
export async function giveBackRoom() {
  await prisma.$executeRaw`VACUUM (FULL) "Release"`.catch((e) => console.error("[Releases] Room not given back:", e instanceof Error ? e.message : e));
}

/** The version people get now: the newest published release's, or the one the app was listed with. */
export async function currentVersion(app: AppInfo): Promise<string> {
  return (await newestRelease(app.slug))?.version ?? app.version;
}

// The last few files asked for, so that many downloads at once need one reading of the database. On
// globalThis, as Next.js can load this module separately for each route.
const MOST_KEPT = 3, kept = ((globalThis as unknown as { releaseFiles?: Map<string, Promise<Uint8Array<ArrayBuffer>>> }).releaseFiles ??= new Map());
function fileOf(id: string, kind: "disk" | "archive"): Promise<Uint8Array<ArrayBuffer>> {
  const name = `${id} ${kind}`;
  let file = kept.get(name);
  kept.delete(name); // Added again below, so the first is the one not asked for the longest
  file ??= prisma.release.findUnique({ where: { id }, select: { disk: kind === "disk", archive: kind === "archive" } }).then((found) => {
    if (!found) throw new Error("The release is gone.");
    return found[kind];
  });
  kept.set(name, file);
  file.catch(() => kept.delete(name));
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
  return file;
}

const often = new SlidingLimit(30, 3600_000);
/** So many files an hour for each visitor. Asking only about one (HEAD) is free. */
export function tooManyDownloads(request: Request): Response | null {
  if (request.method === "HEAD" || often.allow(getClientKey(request))) return null;
  return new Response("That was a lot of downloads. Please try again in an hour.", { status: 429, headers: { "Retry-After": "3600", "Cache-Control": "no-store" } });
}

/** The disk image of the newest version, or the archive of one version for an update. Counted for `request`. */
export async function releaseFile(app: string, build?: number, request?: Request, withBetas = false): Promise<Response> {
  const isUpdate = build !== undefined;
  const found = await prisma.release.findFirst({ where: { app, build, ...visible(withBetas && isUpdate) }, orderBy: { build: "desc" }, omit: { disk: true, archive: true } });
  if (!found) return new Response("There is no such download.", { status: 404 });
  if (request && isDownload(request)) {
    try {
      await countDownload(app, found.version, isUpdate ? "update" : "new");
      await prisma.release.update({ where: { id: found.id }, data: { downloads: { increment: 1 } }, select: { id: true } });
    } catch (err) {
      // A number is never worth a download.
      console.error(`[Downloads] One of ${app} ${found.version} wasn’t counted:`, err instanceof Error ? err.message : err);
    }
  }
  // Next.js answers HEAD with GET's route. The manifest has the archive's size, and `size` is the disk image's.
  const isHead = request?.method === "HEAD";
  const file = isHead ? null : await fileOf(found.id, isUpdate ? "archive" : "disk");
  const size = file?.length ?? (isUpdate ? contents.parse(JSON.parse(Buffer.from(found.manifest.split(".")[0], "base64url").toString())).size : found.size);
  return new Response(file, {
    headers: {
      "Content-Type": isUpdate ? "application/zip" : "application/x-apple-diskimage",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename="${apps[app]?.name ?? app}-${found.version.replace(/[^\w.-]/g, "")}.${isUpdate ? "zip" : "dmg"}"`,
      "Cache-Control": "no-store",
    },
  });
}
