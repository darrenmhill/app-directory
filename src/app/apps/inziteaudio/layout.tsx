import type { Metadata } from "next";
import Link from "next/link";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { DownloadButton } from "./download-button";

const app = apps.inziteaudio;
export const dynamic = "force-dynamic";

export const metadata: Metadata = { metadataBase: new URL(`https://${app.host}`) };

export default async function InziteAudioLayout({ children }: { children: React.ReactNode }) {
  const home = await basePath(app);
  return (
    <div className="flex min-h-screen flex-col bg-[#0b222a] text-[#e8f1f2]">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-6 px-5 py-5">
        <Link href={home || "/"} className="mr-auto rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/apps/inziteaudio/logo-on-dark.svg" alt="InziteAudio" className="h-8 w-auto sm:h-9" />
        </Link>
        <nav className="hidden items-center gap-6 text-sm text-[#b9cdd1] md:flex">
          <Link href={`${home || "/"}#features`} className="hover:text-white">Features</Link>
          <Link href={`${home || "/"}#specs`} className="hover:text-white">Tech specs</Link>
          <Link href={`${home || "/"}#licence`} className="hover:text-white">Licence</Link>
          <Link href={`${home}/support`} className="hover:text-white">Support</Link>
        </nav>
        <span className="hidden sm:block"><DownloadButton app={app} small /></span>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-8 text-sm text-[#8fa9ae]">
          <span className="mr-auto">© {new Date().getFullYear()} Inzite</span>
          <Link href={`${home}/buy`} className="hover:text-white">Buy a licence</Link>
          <Link href={`${home}/support`} className="hover:text-white">Support and feedback</Link>
          <a href="https://inzite.com" className="hover:text-white">More from Inzite</a>
        </div>
        <p className="mx-auto max-w-6xl px-5 pb-8 text-xs leading-relaxed text-[#6f8b91]">
          Mac, macOS, Safari and Apple Music are trademarks of Apple Inc. Spotify is a trademark of Spotify AB. InziteAudio is not made or endorsed by either.
        </p>
      </footer>
    </div>
  );
}
