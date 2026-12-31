/** The apps that have a page, downloads and licences here. Adding one: an entry here, a page in src/app/apps/<slug>. */
export interface AppInfo {
  slug: string;
  name: string;
  /** Its own address, where its page is the first one. */
  host?: string;
  tagline: string;
  version: string;
  requires: string;
  /** Free time after first use. */
  trialHours: number;
  /** How long one payment lasts. */
  licenceDays: number;
  /** Computers one licence works on at a time. */
  maxDevices: number;
  /** For one licence, such as "£9.99"; null until it is decided. */
  price: string | null;
  /** The start of its licence keys. */
  keyPrefix: string;
  /** The environment variable with the address of the file to download. */
  downloadVariable: string;
  downloadFile: string;
}

export const apps: Record<string, AppInfo> = {
  inziteaudio: {
    slug: "inziteaudio",
    name: "InziteAudio",
    host: "audio.inzite.com",
    tagline: "Hear everything on your Mac at 432 Hz",
    version: "1.0",
    requires: "macOS 14.2 or later, Apple silicon",
    trialHours: 24,
    licenceDays: 365,
    maxDevices: 2,
    price: "£9.99",
    keyPrefix: "IA",
    downloadVariable: "INZITEAUDIO_DOWNLOAD_URL",
    downloadFile: "InziteAudio-1.0.dmg",
  },
};

export function findApp(slug: unknown): AppInfo | undefined {
  return typeof slug === "string" && Object.hasOwn(apps, slug) ? apps[slug] : undefined;
}

const pages = ["", "/buy", "/support", "/download"];

export function appOnHost(host: string | null): AppInfo | undefined {
  const name = host?.toLowerCase().split(":")[0];
  return name ? Object.values(apps).find((a) => a.host === name) : undefined;
}

/** At an app's own address "/buy" is its page for buying. For next.config.ts. */
export function hostRewrites() {
  return Object.values(apps).flatMap(({ host, slug }) =>
    host ? pages.map((page) => ({ source: page || "/", has: [{ type: "host" as const, value: host.replaceAll(".", "\\.") }], destination: `/apps/${slug}${page}` })) : [],
  );
}

/** Where a long address leads at the app's own one, if it is one. */
export function shortPath(host: string | null, pathname: string): string | null {
  const app = appOnHost(host), long = `/apps/${app?.slug}`, path = pathname.replace(/\/+$/, "");
  return app && path.startsWith(long) && pages.includes(path.slice(long.length)) ? path.slice(long.length) || "/" : null;
}
