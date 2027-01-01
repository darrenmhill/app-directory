// How often each app is downloaded, by day. Only numbers: nothing about who, as the privacy policy says.
import { licenceApps } from "./apps";
import { prisma } from "./prisma";

/** From the website, or by the app itself when it updates. */
export type DownloadKind = "new" | "update";
export interface Counts { today: number; week: number; month: number; always: number }

const DAYS = 30;
const ROBOT = /bot\b|crawl|spider|preview|monitor|facebookexternalhit/i;

/** The day it is in London, as YYYY-MM-DD. */
export const dayOf = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/** Whether it is the start of a download by a person: not a look (HEAD), the rest of a broken one, or a robot. */
export function isDownload(request: Request): boolean {
  const range = request.headers.get("range");
  return request.method === "GET" && (!range || /^bytes=0-/.test(range)) && !ROBOT.test(request.headers.get("user-agent") ?? "");
}

export async function countDownload(app: string, version: string, kind: DownloadKind): Promise<void> {
  const key = { app, version, day: dayOf(new Date()), kind };
  await prisma.downloadDay.upsert({ where: { app_version_day_kind: key }, create: { ...key, count: 1 }, update: { count: { increment: 1 } } });
}

/** The last `DAYS` days, oldest first. Noon, so that a change of the clocks never skips or repeats one. */
function lastDays(now: Date): string[] {
  const noon = new Date(`${dayOf(now)}T12:00:00Z`).getTime();
  return Array.from({ length: DAYS }, (_, i) => dayOf(new Date(noon - (DAYS - 1 - i) * 86_400_000)));
}

/** For each app that has a release or was ever downloaded. */
export async function downloadCounts(now: Date) {
  const [rows, releases] = await Promise.all([
    prisma.downloadDay.findMany(),
    prisma.release.findMany({ select: { app: true, version: true, build: true, downloads: true }, orderBy: { build: "desc" } }),
  ]);
  const days = lastDays(now), week = days.slice(-7);
  return licenceApps().map((a) => a.slug).filter((slug) => [...rows, ...releases].some((r) => r.app === slug)).map((slug) => {
    const mine = rows.filter((r) => r.app === slug), ours = releases.filter((r) => r.app === slug);
    const sum = (kind: DownloadKind, when: (day: string) => boolean = () => true, version?: string) =>
      mine.filter((r) => r.kind === kind && when(r.day) && (!version || r.version === version)).reduce((total, r) => total + r.count, 0);
    const counts = (kind: DownloadKind): Counts => ({
      today: sum(kind, (day) => day === days[DAYS - 1]), week: sum(kind, (day) => week.includes(day)), month: sum(kind, (day) => days.includes(day)), always: sum(kind),
    });
    const all = { new: counts("new"), update: counts("update") };
    // Newest first: as released, then any whose release is gone.
    const versions = [...new Set([...ours.map((r) => r.version), ...mine.map((r) => r.version).sort().reverse()])];
    return {
      app: slug,
      ...all,
      days: days.map((day) => ({ day, new: sum("new", (d) => d === day), update: sum("update", (d) => d === day) })),
      versions: versions.map((version) => ({ version, new: sum("new", undefined, version), update: sum("update", undefined, version) })).filter((v) => v.new || v.update),
      // The releases' own totals began first, without days or kinds.
      before: Math.max(0, ours.reduce((total, r) => total + r.downloads, 0) - all.new.always - all.update.always),
    };
  });
}

export type AppDownloads = Awaited<ReturnType<typeof downloadCounts>>[number];
