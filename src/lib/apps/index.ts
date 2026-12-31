/** The apps that have a page, downloads and licences here. Adding one: an entry here, a page in src/app/apps/<slug>. */
export interface AppInfo {
  slug: string;
  name: string;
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
