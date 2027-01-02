/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import { apps, generalPage, length } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { downloadLink } from "@/lib/apps/legal";
import { withTerms } from "@/lib/apps/terms";
import { MOVES } from "@/lib/licensing";
import { renewalPromise } from "@/lib/payments/renewal-price";
import { newestRelease } from "@/lib/releases";
import { AcceptDownload } from "../accept-download";
import { LegalPage } from "../legal-page";
import { pageMetadata } from "../metadata";

export const metadata = pageMetadata({ title: "InziteAudio terms", description: "The terms for using InziteAudio.", path: "/terms" });

export default async function TermsPage() {
  const app = await withTerms(apps.inziteaudio), home = await basePath(app), macs = app.maxDevices === 1 ? "one Mac" : `up to ${app.maxDevices} Macs`;
  return (
    <LegalPage
      title="Terms of use"
      intro={<>These terms add to <Link href={generalPage(app, "/terms")} className="text-(--ia-accent) underline underline-offset-4">Inzite’s general terms</Link>, and where they differ, these win for InziteAudio. By clicking Accept and download, you agree to both.</>}
      sections={[
        ["Trying and buying", <><p>You can use InziteAudio free for {length(app.trialDays)} on each Mac. After that it needs a licence. When a trial or licence ends, the app stops working until you have a new licence, and your music plays as normal.</p><p>A licence is for InziteAudio only, on {macs} at a time, and lasts for the time shown when you get it. You can move it between your Macs as often as you like, and to {MOVES} more new ones within a year. If you need more, write to us. The price, and any right to cancel, are shown before you pay. A licence we give you free works in the same way.</p><p>InziteAudio works only on a real Mac. It doesn’t work on a virtual Mac, which is one that a program runs on another computer, with or without a licence.</p></>],
        ["Renewal and price", <><p>A paid licence renews automatically at the end of each period, and we take payment then, until you turn renewal off. You can turn it off at any time from the link in your licence email or on our support page; the licence then works until the end of the period you paid for.</p><p>A discount code lowers your first payment only. Renewals are at the full price, which we show before you pay.</p><p>The price can change when your licence renews. {renewalPromise(app.renewalPrice ?? "bought").terms} We may change how the renewal price is set, also for licences people already have.</p><p>Whatever the reason, if your renewal is going to cost more than the full price you had before, we will email you at least 30 days before it, with the new price and the date it starts. If we don’t, that renewal stays at the old price. If you don’t want to pay the new price, turn renewal off before that date and you won’t be charged. The price never changes during a period you have paid for.</p></>],
        ["What you may do", <><p>You may install and use InziteAudio for yourself or for your work. Please don’t:</p><ul><li>share your licence key with others, sell it or publish it</li><li>get around the trial or the licence check, for example by changing your Mac’s clock or altering the app</li><li>copy, change, sell or take apart the app, except where the law lets you</li></ul><p>We may end a licence that is used in these ways. InziteAudio belongs to Inzite Ltd. You get the right to use it, not to own it.</p></>],
        ["Your music", <p>Only use InziteAudio with music you are allowed to use. You are responsible for having any permission you need, for example to play a converted track or a karaoke version in public, or to share it.</p>],
        ["AI models from others", <p>Some features can use AI models that you download separately. We don’t make, supply or check them. Each has its own terms, and some don’t allow commercial use. Whether to download one, and keeping to its terms, is up to you.</p>],
        ["What to expect", <><p>This is an early version. We work to make it good, but can’t promise that it never fails, suits every Mac or gets every key, chord or voice right. Keep a copy of files that matter to you, start at a low volume, and don’t rely on it where a failure could do harm.</p><p>We make no claims that any tuning, such as 432 Hz, is good for your health.</p></>],
        ["Online checks and updates", <p>InziteAudio goes online to check your trial or licence and to look for updates. Updates are included while your trial or licence runs. You choose when to install one, and you can switch off the look for updates. We may change the app or stop offering it.</p>],
        ["If something goes wrong", <p>Our general terms say what we are and aren’t responsible for, including what can’t be limited; that applies here too. The most we will pay in total is what you paid for your licence in the past 12 months, or £50 if that is more.</p>],
        ["Changes", <p>If we change these terms, we will put the new ones here and ask you to accept them at your next download.</p>],
        ["Questions", <p><Link href={`${home}/support`}>Write to us</Link>. How we handle your information is in our <Link href={`${home}/privacy`}>privacy policy</Link>.</p>],
      ]}
    >
      {(await newestRelease(app.slug)) && (
        <div className="mt-12 rounded-2xl bg-(--ia-panel) p-6 ring-1 ring-(--ia-line)">
          <p className="leading-relaxed">Do you accept these terms and <Link href={generalPage(app, "/terms")} className="text-(--ia-accent) underline underline-offset-4">Inzite’s general terms</Link>, and have you read the <Link href={`${home}/privacy`} className="text-(--ia-accent) underline underline-offset-4">privacy policy</Link>?</p>
          <AcceptDownload slug={app.slug} download={downloadLink(home)} className="inline-block rounded-full bg-accent px-6 py-3 font-semibold text-[#06181e] hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent" />
          {!app.isRegistered && <p className="mt-4 text-sm text-(--ia-soft)">macOS stops this early version the first time. <Link href={`${home}/support`} className="text-(--ia-accent) underline underline-offset-4">See how to open it</Link>.</p>}
        </div>
      )}
    </LegalPage>
  );
}
