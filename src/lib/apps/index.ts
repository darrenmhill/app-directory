/** What an app is sold for. The admin panel can change these; `withTerms` has the current ones. */
export interface Terms {
  /** For one licence, in pence; null until it is decided. */
  pricePence: number | null;
  /** Free time after first use. */
  trialDays: number;
  /** How long one payment lasts. */
  licenceDays: number;
  /** Computers one licence works on at a time. */
  maxDevices: number;
}

/** The apps that have a page, downloads and licences here, all by Inzite Ltd. Adding one: an entry here, a page in src/app/apps/<slug>. */
export interface AppInfo extends Terms {
  slug: string;
  name: string;
  /** Where its pages are on this site. */
  path: string;
  /** Its own address, if it has one: everything then leads there. Add it to the Railway service first. */
  host?: string;
  tagline: string;
  version: string;
  requires: string;
  /** Apple has checked it, so macOS opens it without a warning. Until then its page explains what to do. */
  isRegistered: boolean;
  /**
   * Copies up to this build don't show the site their trial or licence, so this is the newest
   * they are given. Later builds are only for computers with one that runs. Never raise it.
   */
  lastOpenBuild: number;
  /** The start of its licence keys. */
  keyPrefix: string;
}

export const apps: Record<string, AppInfo> = {
  inziteaudio: {
    slug: "inziteaudio",
    name: "InziteAudio",
    path: "/audio",
    // host: "audio.inzite.com",
    tagline: "Music on your Mac at 432 Hz, or without the singer",
    version: "1.0.4",
    lastOpenBuild: 105,
    isRegistered: false,
    requires: "macOS 14.2 or later, Apple silicon",
    trialDays: 7,
    licenceDays: 365,
    maxDevices: 2,
    pricePence: 999,
    keyPrefix: "IA",
  },
};

/** "£9.99", or "£10" for whole pounds. */
export function priceText(pence: number | null): string | null {
  return pence === null ? null : `£${pence % 100 ? (pence / 100).toFixed(2) : pence / 100}`;
}

/** "a year", "2 years" or "30 days". */
export function length(days: number): string {
  const [n, unit] = days % 365 === 0 ? [days / 365, "year"] : [days, "day"];
  return n === 1 ? `a ${unit}` : `${n} ${unit}s`;
}

export function findApp(slug: unknown): AppInfo | undefined {
  return typeof slug === "string" && Object.hasOwn(apps, slug) ? apps[slug] : undefined;
}

const SITE = "https://apps.inzite.com";
const pages = ["", "/karaoke", "/buy", "/buy/thanks", "/support", "/download", "/terms", "/privacy", "/key/:token"];

export function appOnHost(host: string | null, among = Object.values(apps)): AppInfo | undefined {
  const name = host?.toLowerCase().split(":")[0];
  return name ? among.find((a) => a.host === name) : undefined;
}

/** Where its first page is, for links from elsewhere. */
export const appUrl = (app: AppInfo) => (app.host ? `https://${app.host}` : `${SITE}${app.path}`);

interface Route { source: string; destination: string; has?: Host; missing?: Host }
type Host = { type: "host"; value: string }[];

/**
 * How an app's pages are reached, for next.config.ts: under its path on this site or, as soon
 * as it has a `host`, only there, with everything else leading to it.
 */
export function routes({ host, path, slug }: AppInfo): { rewrites: Route[]; redirects: (Route & { permanent: false })[] } {
  const inside = `/apps/${slug}`, permanent = false as const;
  if (!host) {
    return {
      rewrites: pages.map((page) => ({ source: path + page, destination: inside + page })),
      redirects: pages.map((page) => ({ source: inside + page, destination: path + page, permanent })),
    };
  }
  const own: Host = [{ type: "host", value: host.replaceAll(".", "\\.") }];
  return {
    rewrites: pages.map((page) => ({ source: page || "/", has: own, destination: inside + page })),
    redirects: pages.flatMap((page) => [
      { source: inside + page, has: own, destination: page || "/", permanent },
      ...[inside, path].map((start) => ({ source: start + page, missing: own, destination: `https://${host}${page || "/"}`, permanent })),
    ]),
  };
}
