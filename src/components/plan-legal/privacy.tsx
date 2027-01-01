/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import { COMPANY } from "@/app/apps/inziteaudio/legal-page";
import type { AppInfo } from "@/lib/apps";
import { PlanLegalPage } from "./page";

/** The privacy policy of any plan app: what subscribing to it tells this site and Stripe. */
export function PlanPrivacy({ app }: { app: AppInfo }) {
  return (
    <PlanLegalPage
      title={`${app.name} privacy policy`}
      intro={`This policy is about your ${app.name} subscription. We collect what we need to run it, take payment, answer you and keep the service safe. ${COMPANY}, is responsible for this information.`}
      sections={[
        ["What the app sends to this site", <><p>Subscriptions to {app.name} are billed by this site. When you subscribe, {app.name} sends it your organisation’s ID and the email address of the person buying, with the plan, whether you pay monthly or yearly and the number of users you chose. When you change your subscription, it sends your organisation’s ID and what you chose.</p><p>This site tells {app.name} the state of your subscription, so that it knows what your organisation may use.</p></>],
        ["Payments", <><p>Stripe is our payment processor. You pay on a checkout page run by Stripe, and change your card or see invoices in Stripe’s customer portal. Your card details go to Stripe and never reach this site or {app.name}.</p><p>With your subscription we keep your organisation’s ID, the buyer’s email address, your Stripe customer and subscription IDs, the plan, the number of users, the state of the subscription, when it renews and any change that is waiting.</p><p>For each payment we keep the email address, the amount and the VAT in it, the currency, the country used for VAT, the amount of any refund, what the payment was for, the date, and Stripe’s IDs for the invoice and the payment.</p><p>Stripe’s own <a href="https://stripe.com/privacy">privacy policy</a> says what Stripe does with your information.</p></>],
        ["Messages", <p>If you write to us, we keep what you put in the form and use it to answer you. It also reaches us by email.</p>],
        ["The website", <p>Our hosting and security providers record technical details of each visit, such as your IP address, browser and the pages asked for. The contact form uses Cloudflare Turnstile to keep out automated messages, and it checks details of your browser.</p>],
        ["Why we may use it", <p>To provide the subscription you asked for (a contract with you or your organisation), to answer you, prevent misuse and keep the service safe (our legitimate interests), and to meet legal duties, such as keeping accounts.</p>],
        ["Who else sees it", <p>Only the companies that run our service for us: Stripe for payments, Railway for hosting, Cloudflare for security, and our email provider. Some work outside the UK, and where they do we rely on safeguards that UK law recognises. We never sell your information.</p>],
        ["How long we keep it", <><p>If your subscription ends or payment stops, your organisation is locked, and its data in {app.name} is deleted 90 days after the lock. We email your organisation’s administrators 30 and 7 days before, and paying again before then cancels the deletion.</p><p>We keep the records of subscriptions and payments after that for as long as we need them for accounts or legal claims, and messages for as long as we need them to help you.</p></>],
        ["Your rights", <p>You can ask to see your information, correct it, delete it, limit or object to its use, or have a copy to take elsewhere. <Link href="/contact">Write to us</Link> and we will answer within a month. If you aren’t happy with our answer, you can complain to the Information Commissioner’s Office at <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.</p>],
        ["Changes", <p>If we change this policy, the new one will be here with its date.</p>],
      ]}
    />
  );
}
