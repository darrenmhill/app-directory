import Link from "next/link";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { pageMetadata } from "../../metadata";

// Only for someone who has just paid, so kept out of search results.
export const metadata = {
  ...pageMetadata({ title: "Thank you for buying InziteAudio", description: "Your InziteAudio key is on its way by email.", path: "/buy/thanks" }),
  robots: { index: false },
};

export default async function ThanksPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-5xl font-bold tracking-tight">Thank you. Your key is on its way by email.</h1>
      <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
        If it doesn’t arrive, <Link href={`${await basePath(apps.inziteaudio)}/support`} className="text-(--ia-accent) underline underline-offset-4">contact support</Link>.
      </p>
    </main>
  );
}
