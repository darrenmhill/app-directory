import { Steps } from "../first-opening";
import { apps } from "@/lib/apps";
import { LostKeyForm } from "@/components/lost-key-form";
import { MessageForm } from "@/components/message-form";
import { pageMetadata } from "../metadata";

const app = apps.inziteaudio;
export const metadata = pageMetadata({ title: "InziteAudio support", description: "Help, feedback and problem reports for InziteAudio.", path: "/support" });

const help: [string, React.ReactNode][] = [
  ["There is no sound, or nothing is converted", "Open System Settings, then Privacy & Security, then Screen & System Audio Recording, and switch on InziteAudio under System Audio Recording Only. If it is on already, switch it off and on again."],
  ["The tuning looks wrong", "Click Detect Again. If it stays wrong, correct it for that song under Tuning, and InziteAudio will remember."],
  ["The video is ahead of the sound", "Choose Shorter Delay, for Video, for that app under Tuning, and switch off the AI Mixer."],
  ["My licence says it has moved to many new Macs", "To stop keys being passed around, a licence can go to only a few new Macs a year. Going back to one you used before is always fine. If you need more, write to us and we will help."],
  ["My key says it is in use on too many Macs", "On a Mac you no longer use it on, open Settings and click Free This Mac. If you don’t have that Mac any more, write to us."],
];

export default function SupportPage() {
  const portal = process.env.STRIPE_PORTAL_LOGIN_URL;
  const questions: typeof help = portal
    ? [...help, ["How do I stop my subscription or change my card?", <>Open <a href={portal} className="text-(--ia-accent) underline underline-offset-4">Manage your subscription</a> and sign in with the email address you bought with. There you can turn renewal off, change your card or get your invoices. With renewal off, your licence works until the end of the time you have paid for.</>]]
    : help;
  return (
    <main className="mx-auto grid max-w-6xl gap-14 px-5 py-16 lg:grid-cols-2">
      <div>
        <h1 className="text-5xl font-bold tracking-tight">How can we help?</h1>
        <h2 className="mt-10 text-lg font-semibold">macOS won’t open InziteAudio</h2>
        <p className="mt-1.5 leading-relaxed text-(--ia-soft)">This early version isn’t registered with Apple yet, so you tell macOS once that it may open.</p>
        <Steps />
        <dl className="mt-10 space-y-7">
          {questions.map(([title, text]) => (
            <div key={title}>
              <dt className="text-lg font-semibold">{title}</dt>
              <dd className="mt-1.5 leading-relaxed text-(--ia-soft)">{text}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="space-y-8 self-start">
        <MessageForm app={app.slug} turnstileSiteKey={process.env.TURNSTILE_SITE_KEY} />
        <LostKeyForm app={app.slug} turnstileSiteKey={process.env.TURNSTILE_SITE_KEY} />
      </div>
    </main>
  );
}
