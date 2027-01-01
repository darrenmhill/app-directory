// The people who chose to leave a name or an email address when they downloaded an app.
import { z } from "zod";
import { prisma } from "./prisma";

/** As the privacy policies of the apps say: two years. */
export const KEEP_DAYS = 730;

export const downloaderSchema = z.object({
  name: z.string().trim().max(100).regex(/^[^\p{Cc}]*$/u).default(""),
  email: z.string().trim().toLowerCase().max(254).pipe(z.union([z.literal(""), z.email()])).default(""),
  wantsNews: z.boolean().default(false),
});
type Given = z.infer<typeof downloaderSchema>;

const deleteOld = (now: Date) => prisma.downloader.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } });

/** Once for each address. A later download without a name or the tick takes nothing back. */
export async function addDownloader(app: string, { name, email, wantsNews }: Given, now = new Date()): Promise<void> {
  if (!name && !email) return;
  await deleteOld(now);
  if (!email) return void (await prisma.downloader.create({ data: { app, name, createdAt: now } }));
  const given = { ...(name ? { name } : {}), ...(wantsNews ? { newsSince: now } : {}) };
  await prisma.downloader.upsert({ where: { app_email: { app, email } }, create: { app, email, createdAt: now, ...given }, update: given });
}

/** Newest first. Those kept long enough are deleted first. */
export async function downloaders(now = new Date()) {
  await deleteOld(now);
  const all = await prisma.downloader.findMany({ orderBy: { createdAt: "desc" }, take: 1000 });
  return all.map(({ id, app, name, email, newsSince, createdAt }) => ({ id, app, name, email, wantsNews: !!newsSince, createdAt }));
}
export type Downloader = Awaited<ReturnType<typeof downloaders>>[number];
