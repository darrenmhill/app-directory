"use client";
import { useRef } from "react";

/** What to do while the app isn't registered with Apple, in the words macOS uses. */
export function Steps() {
  return (
    <ol className="mt-5 list-decimal space-y-4 pl-6 leading-relaxed marker:font-bold marker:text-(--ia-accent)">
      <li>Open the file you downloaded and drag <strong>InziteAudio</strong> onto <strong>Applications</strong>.</li>
      <li>Open InziteAudio from Applications. macOS will say <strong>“InziteAudio” Not Opened</strong>. Click <strong>Done</strong>, not Move to Bin.</li>
      <li>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>. Scroll down to InziteAudio and click <strong>Open Anyway</strong>.</li>
      <li>Switch InziteAudio on and play something. When macOS asks to let it record audio, click <strong>Allow</strong>. It needs that to hear your music, which never leaves your Mac.</li>
    </ol>
  );
}

/** The download itself works without this script; with it, the steps appear as it starts. */
export function DownloadLink({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <a href={href} className={className} onClick={() => dialog.current?.showModal()}>{children}</a>
      <dialog
        ref={dialog}
        aria-labelledby="first-opening-title"
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-(--ia-line-strong) bg-(--ia-page) p-0 text-left text-base font-normal text-(--ia-text) backdrop:bg-black/60"
      >
        <div className="p-6 sm:p-8">
          <h2 id="first-opening-title" className="text-2xl font-bold tracking-tight">InziteAudio is downloading</h2>
          <p className="mt-2 leading-relaxed text-(--ia-soft)">This early version isn’t registered with Apple yet, so macOS blocks it until you say it may open. You do this once.</p>
          <Steps />
          <button type="button" onClick={() => dialog.current?.close()} className="mt-7 rounded-full bg-accent px-6 py-2.5 font-semibold text-[#06181e] hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">Got it</button>
        </div>
      </dialog>
    </>
  );
}
