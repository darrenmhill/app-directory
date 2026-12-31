import type { Metadata } from "next";
import { apps, appUrl, length } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";

const app = apps.inziteaudio;

/** What search engines and shared links show for one of the app's pages. `share` is in public/apps/inziteaudio. */
export function pageMetadata({ title, description, path, share = "share-tuning.jpg", shareAlt = "InziteAudio: your music at 432 Hz, live", keywords }: { title: string; description: string; path: string; share?: string; shareAlt?: string; keywords?: string[] }): Metadata {
  const url = appUrl(app) + path, images = [{ url: new URL(`/apps/${app.slug}/${share}`, url).href, width: 1200, height: 630, alt: shareAlt }];
  return {
    title: { absolute: title },
    description,
    keywords,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: app.name, locale: "en_GB", title, description, url, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

/** Of a landing page, which also tells of the free trial. */
export async function landingMetadata({ about, ...page }: Omit<Parameters<typeof pageMetadata>[0], "description"> & { about: string }): Promise<Metadata> {
  return pageMetadata({ ...page, description: `${about} Free for ${length((await withTerms(app)).trialDays)}.` });
}
