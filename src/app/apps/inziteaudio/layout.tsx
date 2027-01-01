import { headers } from "next/headers";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { apps, appUrl } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { ThemeButton, themeScript } from "./theme";
import { DownloadButton } from "./download-button";

const app = apps.inziteaudio;
export const dynamic = "force-dynamic";

const files = `/apps/${app.slug}`;
export const metadata: Metadata = {
  metadataBase: new URL(appUrl(app)),
  applicationName: app.name,
  icons: {
    icon: [{ url: `${files}/icon-96.png`, sizes: "96x96", type: "image/png" }, { url: `${files}/icon.svg`, type: "image/svg+xml" }],
    apple: { url: `${files}/apple-touch-icon.png`, sizes: "180x180" },
  },
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f3f7f8" }, { media: "(prefers-color-scheme: dark)", color: "#0b222a" }] };

export default async function InziteAudioLayout({ children }: { children: React.ReactNode }) {
  const home = await basePath(app), nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <div className="flex min-h-screen flex-col ia bg-(--ia-page) text-(--ia-text)">
      {/* Browsers hide the number from scripts, so React would see a difference */}
      <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript }} />
      <header className="mx-auto flex w-full max-w-6xl items-center gap-6 px-5 py-5">
        <Link href={home || "/"} className="mr-auto rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          {/* eslint-disable @next/next/no-img-element */}
          <img src="/apps/inziteaudio/logo-on-dark.svg" alt="InziteAudio" className="ia-dark h-8 w-auto sm:h-9" />
          <img src="/apps/inziteaudio/logo.svg" alt="InziteAudio" className="ia-light h-8 w-auto sm:h-9" />
          {/* eslint-enable @next/next/no-img-element */}
        </Link>
        <nav className="hidden items-center gap-6 text-sm text-(--ia-soft) md:flex">
          <Link href={home || "/"} className="hover:text-(--ia-text)">432 Hz</Link>
          <Link href={`${home}/karaoke`} className="hover:text-(--ia-text)">Karaoke</Link>
          <Link href={`${home || "/"}#specs`} className="hover:text-(--ia-text)">Tech specs</Link>
          <Link href={`${home || "/"}#licence`} className="hover:text-(--ia-text)">Licence</Link>
          <Link href={`${home}/support`} className="hover:text-(--ia-text)">Support</Link>
        </nav>
        <ThemeButton />
        <span className="hidden sm:block"><DownloadButton app={app} small /></span>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-(--ia-line)">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-8 text-sm text-(--ia-faint)">
          <span className="mr-auto">© {new Date().getFullYear()} Inzite Ltd</span>
          <Link href={home || "/"} className="hover:text-(--ia-text)">432 Hz</Link>
          <Link href={`${home}/karaoke`} className="hover:text-(--ia-text)">Karaoke</Link>
          <Link href={`${home}/buy`} className="hover:text-(--ia-text)">Buy a licence</Link>
          <Link href={`${home}/support`} className="hover:text-(--ia-text)">Support and feedback</Link>
          <Link href={`${home}/terms`} className="hover:text-(--ia-text)">Terms</Link>
          <Link href={`${home}/privacy`} className="hover:text-(--ia-text)">Privacy</Link>
          <a href="https://inzite.com" className="hover:text-(--ia-text)">More from Inzite</a>
        </div>
        <p className="mx-auto max-w-6xl px-5 pb-8 text-xs leading-relaxed text-(--ia-faint)">
          Mac, macOS, Safari and Apple Music are trademarks of Apple Inc. Spotify is a trademark of Spotify AB. InziteAudio is not made or endorsed by either.
        </p>
      </footer>
    </div>
  );
}
