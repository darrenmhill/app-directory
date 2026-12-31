/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { COMPANY, LegalPage } from "../legal-page";
import { pageMetadata } from "../metadata";

export const metadata = pageMetadata({ title: "InziteAudio privacy policy", description: "What InziteAudio and its website know about you, and what they don’t.", path: "/privacy" });

export default async function PrivacyPage() {
  const home = await basePath(apps.inziteaudio);
  return (
    <LegalPage
      title="Privacy policy"
      intro={`Your music stays on your Mac. We collect only what we need to run licences, answer you and keep the site safe. ${COMPANY}, is responsible for this information.`}
      sections={[
        ["What stays on your Mac", <p>The sound InziteAudio hears, the songs you play, their names, keys and chords, your settings and any files you convert are never sent to us. The app has no adverts and no tracking.</p>],
        ["What the app sends", <><p>To check your trial or licence, the app sends:</p><ul><li>a code made from your Mac’s hardware, which tells us it is the same Mac but not whose it is</li><li>your licence key, if you have one</li><li>the version of the app</li></ul><p>We keep the code and version with the dates your trial started and the app last checked. Looking for an update sends nothing about you or your Mac beyond the request itself.</p></>],
        ["Licences", <p>For a licence we keep your email address, your name if we have it, how long the licence lasts, which Macs use it and any notes we need to look after it. We keep the key only in a scrambled form.</p>],
        ["Messages", <p>If you write to us, we keep what you put in the form and use it to answer you and improve the app. It also reaches us by email.</p>],
        ["The website", <><p>Our hosting and security providers record technical details of each visit, such as your IP address, browser and the pages asked for. We count downloads, but not who made them. The form uses Cloudflare Turnstile to keep out automated messages, and it checks details of your browser.</p><p>If you choose light or dark, your browser remembers it. We use no advertising or analytics cookies on these pages.</p></>],
        ["Why we may use it", <p>To provide the trial and licence you asked for (a contract with you), to answer you, prevent misuse and keep the service safe (our legitimate interests), and to meet legal duties, such as keeping accounts.</p>],
        ["Who else sees it", <p>Only the companies that run our service for us: Railway for hosting, Cloudflare for security, and our email provider. Some work outside the UK, and where they do we rely on safeguards that UK law recognises. We never sell your information.</p>],
        ["How long we keep it", <p>Licence details for as long as the licence lasts, and after that as long as we need them for renewals, accounts or legal claims. Messages for as long as we need them to help you. The record that a Mac has had its free trial stays, so that the trial can’t be started again.</p>],
        ["Your rights", <p>You can ask to see your information, correct it, delete it, limit or object to its use, or have a copy to take elsewhere. <Link href={`${home}/support`}>Write to us</Link> and we will answer within a month. If you aren’t happy with our answer, you can complain to the Information Commissioner’s Office at <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.</p>],
        ["Changes", <p>If we change this policy, the new one will be here with its date.</p>],
      ]}
    />
  );
}
