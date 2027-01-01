import { generalPage, type AppInfo } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { downloadLink } from "@/lib/apps/legal";
import { newestRelease } from "@/lib/releases";
import { DownloadLink } from "./first-opening";

/** Says so when there is nothing to download yet, rather than leading nowhere. */
export async function DownloadButton({ app, small = false }: { app: AppInfo; small?: boolean }) {
  const size = small ? "px-4 py-2 text-sm" : "px-7 py-3.5 text-lg";
  if (!(await newestRelease(app.slug))) {
    return <span className={`inline-block rounded-full border border-(--ia-line-strong) font-semibold text-(--ia-soft) ${size}`}>Download opens soon</span>;
  }
  const className = `inline-block cursor-pointer rounded-full bg-accent font-semibold text-[#06181e] transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent ${size}`;
  const base = await basePath(app);
  return <DownloadLink base={base} general={generalPage(app, "/terms")} download={downloadLink(base)} showsSteps={!app.isRegistered} className={className}>{small ? "Download" : "Download for Mac"}</DownloadLink>;
}
