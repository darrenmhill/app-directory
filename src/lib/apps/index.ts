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

/**
 * The apps sold here, all by Inzite Ltd. A "licence" app has a page, downloads and licences: adding one
 * takes an entry here and a page in src/app/apps/<slug>. A "plan" app is a web app with its own
 * accounts, sold as plans (src/lib/plans); it has none of those, so its licence fields are empty.
 */
export interface AppInfo extends Terms {
  slug: string;
  name: string;
  kind: "licence" | "plan";
  /** Where its pages are on this site. */
  path: string;
  /** Its own address, if it has one: everything then leads there. Add it to the Railway service first. */
  host?: string;
  tagline: string;
  version: string;
  requires: string;
  /** Apple has checked it, so macOS opens it without a warning. Until then its page explains what to do. */
  isRegistered: boolean;
  /** The start of its licence keys. */
  keyPrefix: string;
}

export const apps: Record<string, AppInfo> = {
  inziteaudio: {
    slug: "inziteaudio",
    name: "InziteAudio",
    kind: "licence",
    path: "/audio",
    // host: "audio.inzite.com",
    tagline: "Music on your Mac at 432 Hz, or without the singer",
    version: "1.0.2",
    isRegistered: false,
    requires: "macOS 14.2 or later, Apple silicon",
    trialDays: 7,
    licenceDays: 365,
    maxDevices: 2,
    pricePence: 999,
    keyPrefix: "IA",
  },
  pecc: {
    slug: "pecc",
    name: "PE-CC",
    kind: "plan",
    path: "/pecc",
    tagline: "Plans for PE-CC, a web app",
    version: "",
    isRegistered: false,
    requires: "",
    trialDays: 0,
    licenceDays: 365,
    maxDevices: 1,
    pricePence: null,
    keyPrefix: "",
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

/** The apps that are sold as licences. Anything to do with pages, downloads or keys is only for these. */
export const licenceApps = () => Object.values(apps).filter((a) => a.kind === "licence");

/** The web apps sold as plans (src/lib/plans). */
export const planApps = () => Object.values(apps).filter((a) => a.kind === "plan");

export function findPlanApp(slug: unknown): AppInfo | undefined {
  const app = findApp(slug);
  return app?.kind === "plan" ? app : undefined;
}

export function findLicenceApp(slug: unknown): AppInfo | undefined {
  const app = findApp(slug);
  return app?.kind === "licence" ? app : undefined;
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
 * A plan app's terms and privacy policy, which one route serves for all of them
 * (src/app/plans/[slug]): under the app's path, and under /apps/<slug>, which apps link to.
 */
export function planRewrites({ path, slug }: AppInfo): Route[] {
  return [path, `/apps/${slug}`].flatMap((start) =>
    ["/terms", "/privacy"].map((page) => ({ source: start + page, destination: `/plans/${slug}${page}` })),
  );
}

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
