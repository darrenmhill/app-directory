/* eslint-disable react/jsx-key -- the sections never change places */
import Link from "next/link";
import type { Plan } from "@/generated/prisma/client";
import { SiteLegalPage } from "@/components/legal-page";
import { generalPage, priceText, type AppInfo } from "@/lib/apps";
import { isSelfService, priceFor } from "@/lib/plans/plans";

const users = (n: number) => `${n} ${n === 1 ? "user" : "users"}`;

/** One plan and what it costs, before VAT. */
function planLine(plan: Plan, selfServeMaxUsers: number): string {
  if (!isSelfService(plan, { selfServeMaxUsers })) return `${plan.name}: by agreement. Contact us.`;
  const offered = (["month", "year"] as const).flatMap((interval) => {
    const price = priceFor(plan, interval);
    return price ? [{ ...price, per: `+ VAT a ${interval}` }] : [];
  });
  const base = offered.map((p) => `${priceText(p.basePence)} ${p.per}`).join(" or ");
  const extra = offered.filter((p) => p.extraPence !== null).map((p) => `${priceText(p.extraPence)} ${p.per}`).join(" or ");
  const more = extra && plan.maxUsers! > plan.includedUsers ? `Each extra user is ${extra}, up to ${users(plan.maxUsers!)} in all.` : "No extra users.";
  return `${plan.name}: ${users(plan.includedUsers)}${plan.includedUsers === 1 ? "" : " included"}. ${base}. ${more}`;
}

/** The terms of any plan app, with its plans on sale. */
export function PlanTerms({ app, plans, settings }: { app: AppInfo; plans: Plan[]; settings: { selfServeMaxUsers: number; trialDays: number } }) {
  const { selfServeMaxUsers, trialDays } = settings;
  const trial: [string, React.ReactNode][] = trialDays > 0
    ? [["Free trial", <p>A first subscription starts with a free trial of {trialDays} {trialDays === 1 ? "day" : "days"}. We take your card at the start and charge it when the trial ends, unless you cancel before then. Cancel during the trial and you pay nothing. The trial is given once for each organisation.</p>]]
    : [];
  return (
    <SiteLegalPage
      title={`${app.name} terms of use`}
      intro={<>These terms add to <Link href={generalPage(app, "/terms")}>Inzite’s general terms</Link>, and where they differ, these win for {app.name}. By ticking the box to accept them, you agree to both.</>}
      sections={[
        ["Who subscribes", <p>{app.name} is a web app, and it is sold as a subscription for an organisation, which can be one person. If you subscribe or make changes for an organisation, you confirm that you may accept these terms for it. “You” means that organisation.</p>],
        ["Plans and prices", <><p>Each plan includes a number of users. Some plans let you add more, at a price for each extra user. The plans on sale now are:</p><ul>{plans.map((plan) => <li key={plan.id}>{planLine(plan, selfServeMaxUsers)}</li>)}</ul><p>Prices are before VAT. VAT is added for your country where it applies, and shown before you pay.</p></>],
        ["Monthly or yearly", <p>You pay monthly or yearly, in advance. Your subscription renews automatically at the end of each period, and we take payment then, until you cancel it. The shortest period is one month.</p>],
        ...trial,
        ["Changing your plan", <><p>Moving to a higher plan, moving from monthly to yearly and adding users apply at once. You are charged pro rata for the time left.</p><p>Moving to a lower plan, removing users and moving from yearly to monthly apply at the end of the paid period, with no refund or credit. Until then you keep what you paid for.</p><p>Removing a person from your organisation does not reduce the number of users you pay for: reduce that number yourself on the Billing page in {app.name}. If you move to fewer users than you have, or to a smaller plan, you keep what you have but can’t add more.</p></>],
        ["Price rises", <p>We may change the price of renewal. If the price goes up, we will email you at least 30 days before your next renewal, with the new price and the date it starts. If you don’t want to pay the new price, turn renewal off before that date and you won’t be charged.</p>],
        ["Cancelling", <p>You can cancel at any time through the customer portal run by Stripe, which your organisation’s administrator opens from the Billing page in {app.name}. Cancelling takes effect at the end of the paid period: {app.name} works until then, and there is no refund for the time left. This does not take away any right the law gives you.</p>],
        ["If payment stops or the subscription ends", <><p>When your subscription ends, or a payment fails and is not made good by the end of the paid period, your organisation is locked. Its members can sign in but see only a page saying that the subscription has ended, and nothing runs for the organisation.</p><p>Its data is kept, but hidden, and is deleted 90 days after the lock. We email your organisation’s administrators 30 and 7 days before. If you pay again before then, access comes back and the deletion is cancelled.</p></>],
        ["Enterprise and larger teams", <p>Enterprise, and any organisation with more than {users(selfServeMaxUsers)}, is by agreement: <Link href="/contact">contact us</Link>.</p>],
        ["Questions", <p><Link href="/contact">Write to us</Link>. How we handle your information is in our <Link href={`${app.path}/privacy`}>privacy policy</Link>.</p>],
      ]}
    />
  );
}
