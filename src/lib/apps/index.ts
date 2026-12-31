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
  /** Such as "£29 a year"; null until it is decided. */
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
    price: null,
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

/** At an app's own address "/buy" is its page for buying, and the long address leads there. */
export function onHost(host: string | null, pathname: string): { rewrite: string } | { redirect: string } | null {
  const app = appOnHost(host);
  if (!app) return null;
  const path = pathname.replace(/\/+$/, ""), long = `/apps/${app.slug}`;
  if (pages.includes(path)) return { rewrite: long + path };
  if (path.startsWith(long) && pages.includes(path.slice(long.length))) return { redirect: path.slice(long.length) || "/" };
  return null;
}
