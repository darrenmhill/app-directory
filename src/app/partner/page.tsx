import { appUrl, apps } from "@/lib/apps";
import { partnerMetadata } from "./metadata";

export const metadata = partnerMetadata;

/** Where someone lands whose link was cut short. */
export default function PartnersPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-12">
      <h1 className="text-3xl font-bold">InziteAudio partners</h1>
      <p className="mt-4">Each partner has a page of their own, with their code, their sales and what they have earned. Please open it with the whole link we sent you.</p>
      <p className="mt-4">If you no longer have that link, <a href={`${appUrl(apps.inziteaudio)}/support`} className="font-semibold text-accent-dark underline underline-offset-4">write to us</a> and we will send you a new one.</p>
    </main>
  );
}
