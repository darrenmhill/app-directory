/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import { SiteLegalPage } from "@/components/legal-page";
import { generalPage, type AppInfo } from "@/lib/apps";

/** The privacy policy of any plan app: what subscribing to it tells this site and Stripe, and what the app itself holds. */
export function PlanPrivacy({ app }: { app: AppInfo }) {
  const list = (sentences: string[]) => <ul>{sentences.map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>;
  const own: [string, React.ReactNode][] = app.privacy
    ? [[`What ${app.name} itself holds`, list(app.privacy.holds)], ["Who else sees it", list(app.privacy.sharedWith)]]
    : [];
  return (
    <SiteLegalPage
      title={`${app.name} privacy policy`}
      intro={<>This policy is about {app.name} and your subscription to it. We collect what we need to run it, take payment, answer you and keep the service safe. This policy adds to <Link href={generalPage(app, "/privacy")}>Inzite’s general privacy policy</Link>, and where they differ, this one wins for {app.name}.</>}
      sections={[
        ...own,
        ["What the app sends to this site", <><p>Subscriptions to {app.name} are billed by this site. When you subscribe, {app.name} sends it your organisation’s ID and the email address of the person buying, with the plan, whether you pay monthly or yearly and the number of users you chose. When you change your subscription, it sends your organisation’s ID and what you chose.</p><p>This site tells {app.name} the state of your subscription, so that it knows what your organisation may use.</p></>],
        ["Payments", <><p>You pay on a checkout page run by Stripe, and change your card or see invoices in Stripe’s customer portal. Your card details go to Stripe and never reach this site or {app.name}.</p><p>With your subscription we keep your organisation’s ID, the buyer’s email address, your Stripe customer and subscription IDs, the plan, the number of users, the state of the subscription, when it renews, any change that is waiting and when you agreed to the terms.</p><p>For each payment we keep the email address, the amount and the VAT in it, the currency, the country used for VAT, the amount of any refund, what the payment was for, the date, and Stripe’s IDs for the invoice and the payment.</p></>],
        ["Why we may use it", <p>To provide the subscription you asked for (a contract with you or your organisation).</p>],
        ["How long we keep it", <><p>If your subscription ends or payment stops, your organisation is locked, and its data in {app.name} is deleted 90 days after the lock. We email your organisation’s administrators 30 and 7 days before, and paying again before then cancels the deletion.</p><p>We keep the records of subscriptions and payments after that for as long as we need them for accounts or legal claims.</p></>],
      ]}
    />
  );
}
