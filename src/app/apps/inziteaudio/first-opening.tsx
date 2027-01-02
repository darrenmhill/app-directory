"use client";
import { useRef, useState } from "react";
import { AcceptDownload } from "./accept-download";

const Icon = ({ className }: { className: string }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/apps/inziteaudio/icon-96.png" alt="" className={className} />
);
const Press = ({ children }: { children: React.ReactNode }) => <span className="rounded-full outline-3 outline-offset-3 outline-[#DD554F]">{children}</span>;
const picture = "mt-3 rounded-xl border border-(--ia-line-strong) bg-[#dfe7e9] p-3 font-sans text-[13px] leading-snug text-[#1d1d1f] select-none sm:p-5";

/** Drawn after macOS's own message, with the button to click marked. */
function Message() {
  return (
    <div role="img" aria-label="macOS’s message: “InziteAudio” Not Opened. The button to click, Done, is on the left. Move to Bin is on the right." className={picture}>
      <div aria-hidden className="mx-auto w-64 max-w-full rounded-3xl bg-[#f4f4f5] p-5 shadow-lg">
        <span className="relative inline-block"><Icon className="size-13" /><span className="absolute -right-2 -bottom-1 text-2xl leading-none">⚠️</span></span>
        <p className="mt-3 font-bold">“InziteAudio” Not Opened</p>
        <p className="mt-1.5 text-xs">Apple could not verify “InziteAudio” is free of malware that may harm your Mac or compromise your privacy.</p>
        <div className="mt-4 grid grid-cols-2 gap-3 text-center font-medium">
          <Press><span className="block rounded-full bg-black/10 py-1.5">Done</span></Press>
          <span className="rounded-full bg-[#2f7bf6] py-1.5 text-white opacity-50">Move to Bin</span>
        </div>
      </div>
    </div>
  );
}

/** Drawn after System Settings, down at Security. */
function Settings() {
  return (
    <div role="img" aria-label="System Settings, Privacy & Security, scrolled down to Security. It says that InziteAudio was blocked to protect your Mac. The button to click, Open Anyway, is beside it." className={picture}>
      <div aria-hidden className="overflow-hidden rounded-2xl bg-[#f4f4f5] shadow-lg">
        <div className="flex items-center gap-1.5 border-b border-black/10 px-3 py-2.5">
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => <span key={c} className="size-2.5 rounded-full" style={{ background: c }} />)}
          <span className="ml-3 font-bold">Privacy &amp; Security</span>
        </div>
        <div className="p-3 sm:p-4">
          <p className="mb-2 font-bold">Security</p>
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
            <Icon className="size-8" />
            <span className="min-w-36 flex-1">“InziteAudio” was blocked to protect your Mac.</span>
            <Press><span className="block rounded-full bg-black/10 px-3 py-1 font-medium">Open Anyway</span></Press>
          </div>
        </div>
      </div>
    </div>
  );
}

/** What to do while the app isn't registered with Apple, in the words macOS uses. */
export function Steps() {
  return (
    <ol className="mt-5 list-decimal space-y-5 pl-6 leading-relaxed marker:font-bold marker:text-(--ia-accent)">
      <li>Open the file you downloaded and drag <strong>InziteAudio</strong> onto <strong>Applications</strong>.</li>
      <li>Open InziteAudio from Applications. macOS stops it. Click <strong>Done</strong>, not Move to Bin.<Message /></li>
      <li>
        Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>, and scroll down to <strong>Security</strong>. Click <strong>Open Anyway</strong>.
        <Settings />
        <a href="x-apple.systempreferences:com.apple.preference.security?Security" className="mt-3 inline-block font-semibold text-(--ia-accent) underline underline-offset-2">Open Privacy &amp; Security on this Mac</a>
      </li>
      <li>macOS asks once more. Click <strong>Open Anyway</strong> and use your password or Touch ID.</li>
      <li>Switch InziteAudio on and play something. When macOS asks to let it record audio, click <strong>Allow</strong>. It needs that to hear your music, which never leaves your Mac.</li>
    </ol>
  );
}

const button = "rounded-full px-6 py-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";
const filled = `${button} bg-accent text-[#06181e] hover:bg-accent-hover`;

/** Asks to accept the terms, and shows the steps as the download starts. Without this script the link leads to the terms, which end with the same question. */
export function DownloadLink({ base, general, download, showsSteps, className, children }: { base: string; /** Where the terms for every app are. */ general: string; download: string; showsSteps: boolean; className: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [hasAccepted, setHasAccepted] = useState(false);
  const close = () => dialog.current?.close();
  const terms = (page: string, name: string) => <a href={`${base}/${page}`} target="_blank" className="font-semibold text-(--ia-accent) underline underline-offset-2">{name}</a>;
  return (
    <>
      <a href={`${base}/terms`} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); setHasAccepted(false); dialog.current?.showModal(); }}>{children}</a>
      <dialog
        ref={dialog}
        aria-labelledby="download-title"
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-(--ia-line-strong) bg-(--ia-page) p-0 text-left text-base font-normal text-(--ia-text) backdrop:bg-black/60"
      >
        <div className="max-h-[calc(100dvh-3rem)] overflow-y-auto p-6 sm:p-8">
          {/* Not a heading: it is in the page several times, and the first would come before the title */}
          <p id="download-title" className="text-2xl font-bold tracking-tight">{hasAccepted ? "InziteAudio is downloading" : "Before you download"}</p>
          {hasAccepted ? (
            <>
              {showsSteps && <><p className="mt-2 leading-relaxed text-(--ia-soft)">This early version isn’t registered with Apple yet, so macOS blocks it until you say it may open. You do this once.</p><Steps /></>}
              <button type="button" onClick={close} className={`mt-7 ${filled}`}>Got it</button>
            </>
          ) : (
            <>
              <p className="mt-3 leading-relaxed">Please read and accept the {terms("terms", "terms of use")}. These add to <a href={general} target="_blank" className="font-semibold text-(--ia-accent) underline underline-offset-2">Inzite’s general terms</a>, which you accept too. The {terms("privacy", "privacy policy")} says what we do with your information. In short:</p>
              <ul className="mt-4 list-disc space-y-1.5 pl-5 leading-relaxed text-(--ia-soft)">
                <li>It is free to try, then needs a licence.</li>
                <li>Only use it with music you are allowed to use.</li>
                <li>Your music stays on your Mac.</li>
              </ul>
              {/* The page stays, so the steps can take the question's place. */}
              <AcceptDownload slug="inziteaudio" download={download} onStart={() => setTimeout(() => setHasAccepted(true))} className={filled}>
                <button type="button" onClick={close} className={`${button} border border-(--ia-line-strong)`}>Cancel</button>
              </AcceptDownload>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
