/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import { apps, generalPage } from "@/lib/apps";
import { DELIVER_HOURS, LOST_HOURS } from "@/lib/licensing/key-link";
import { LegalPage } from "../legal-page";
import { pageMetadata } from "../metadata";

export const metadata = pageMetadata({ title: "InziteAudio privacy policy", description: "What InziteAudio and its website know about you, and what they don’t.", path: "/privacy" });

export default async function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro={<>Your music stays on your Mac. We collect only what we need to run licences, answer you and keep the site safe. This policy adds to <Link href={generalPage(apps.inziteaudio, "/privacy")} className="text-(--ia-accent) underline underline-offset-4">Inzite’s general privacy policy</Link>, and where they differ, this one wins for InziteAudio.</>}
      sections={[
        ["What stays on your Mac", <p>The sound InziteAudio hears, the songs you play, their names, keys and chords, your settings and any files you convert are never sent to us. The same goes for the Sing page: the words it writes down, your corrections and your scores are kept in files on your Mac, which you can delete in the app. Your voice from the microphone is used while you sing and is never saved. The app has no adverts and no tracking.</p>],
        ["What the app sends", <><p>To check your trial or licence, the app sends:</p><ul><li>a code made from your Mac’s hardware, which tells us it is the same Mac but not whose it is</li><li>your licence key, if you have one</li><li>the version of the app</li></ul><p>We keep the code with the dates your trial started and the app last checked, and a list of the versions your Mac has had and when. With a licence, that list is linked to your licence details. When the app looks for an update, it shows our last answer about your trial or licence, which holds the same code and the last five characters of any key, because updates are only for those who have one.</p></>],
        ["Licences", <p>For a licence we keep your email address, your name if we have it, how long the licence lasts, which Macs use it, which it was put on in the past year and any notes we need to look after it. We keep the key only in a scrambled form.</p>],
        ["Payments", <><p>If you buy a licence, you pay on a checkout page run by Stripe.</p><p>With your licence we keep your Stripe customer and subscription IDs, the state of your subscription and when it renews, and whether the email with your key link was sent.</p><p>If you use a code, we keep which one with your payment. If it is a partner’s, the partner sees how many sales the code made and what they earned, but not who bought.</p><p>For each payment we keep your email address, the amount and the VAT in it, the currency, the country used for VAT, the amount of any refund, whether it was a first payment or a renewal, the date, and Stripe’s IDs for the invoice and the payment.</p></>],
        ["Key emails", <><p>We never email your licence key. We email a link to a page that shows it once, and after you buy, the thank-you page can show it once too. A link to your key after you buy, or after we make you a new one, works for {DELIVER_HOURS} hours. A link you ask for because you lost your key works for {LOST_HOURS} hour.</p><p>Until a link’s key has been shown or replaced, we keep an encrypted copy of the key for it. We also keep a record of the emails that tell you a key was stopped, restored or replaced, with the last five characters of that key.</p></>],
        ["Messages", <p>We also use what you write to us to improve the app.</p>],
        ["If you tell us who you are", <p>You can give your name or email address when you download, but you don’t have to. We keep what you give with the date, and use it to help you get started. We email you news and offers only if you tick the box for them, and you can stop them at any time by writing to us. We delete these details after two years, or sooner if you ask.</p>],
        ["The website", <p>We count downloads. If you choose light or dark, your browser remembers it.</p>],
        ["The country cookie", <p>Prices are shown for a country, with its VAT where there is any. If you choose a country from the menu beside a price, your browser keeps a cookie named <code>country</code> for 365 days. Its value is that country’s two-letter code, or <code>OTHER</code> for another country. We use it only to show you the price.</p>],
        ["The purchase cookie", <p>When you go to the checkout, your browser keeps a cookie named <code>__Host-bought</code> for {DELIVER_HOURS} hours. Its value is a random code that lets the thank-you page show your key to you and nobody else. We use it for nothing else. Stripe gets a fingerprint of the code, which can’t be turned back into it.</p>],
        ["Why we may use it", <><p>To provide the trial and licence you asked for (a contract with you).</p><p>To help people who told us who they are when they downloaded (our legitimate interest).</p><p>To send news and offers, only if you agreed (your consent, which you can take back).</p></>],
        ["How long we keep it", <p>Licence details for as long as the licence lasts, and after that as long as we need them for renewals, accounts or legal claims. The record that a Mac has had its free trial stays, so that the trial can’t be started again.</p>],
      ]}
    />
  );
}
