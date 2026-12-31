import { apps } from "@/lib/apps";
import { MessageForm } from "@/components/message-form";
import { pageMetadata } from "../metadata";

const app = apps.inziteaudio;
export const metadata = pageMetadata({ title: "InziteAudio support", description: "Help, feedback and problem reports for InziteAudio.", path: "/support" });

const help = [
  ["macOS says “InziteAudio” Not Opened", "Click Done, not Move to Bin. Open System Settings, then Privacy & Security, scroll down to InziteAudio and click Open Anyway. You do this once, until InziteAudio is registered with Apple."],
  ["There is no sound, or nothing is converted", "Open System Settings, then Privacy & Security, then Screen & System Audio Recording, and switch on InziteAudio under System Audio Recording Only. If it is on already, switch it off and on again."],
  ["The tuning looks wrong", "Click Detect Again. If it stays wrong, correct it for that song under Tuning, and InziteAudio will remember."],
  ["The video is ahead of the sound", "Choose Shorter Delay, for Video, for that app under Tuning, and switch off the AI Mixer."],
  ["My key says it is in use on too many Macs", "On a Mac you no longer use it on, open Settings and click Free This Mac. If you don’t have that Mac any more, write to us."],
];

export default function SupportPage() {
  return (
    <main className="mx-auto grid max-w-6xl gap-14 px-5 py-16 lg:grid-cols-2">
      <div>
        <h1 className="text-5xl font-bold tracking-tight">How can we help?</h1>
        <dl className="mt-10 space-y-7">
          {help.map(([title, text]) => (
            <div key={title}>
              <dt className="text-lg font-semibold">{title}</dt>
              <dd className="mt-1.5 leading-relaxed text-(--ia-soft)">{text}</dd>
            </div>
          ))}
        </dl>
      </div>
      <MessageForm app={app.slug} turnstileSiteKey={process.env.TURNSTILE_SITE_KEY} />
    </main>
  );
}
