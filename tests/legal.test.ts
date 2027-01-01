import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import nextConfig from "../next.config";
import AudioPrivacyPage from "../src/app/apps/inziteaudio/privacy/page";
import AudioTermsPage from "../src/app/apps/inziteaudio/terms/page";
import PrivacyPage from "../src/app/plans/[slug]/privacy/page";
import TermsPage from "../src/app/plans/[slug]/terms/page";
import GeneralPrivacyPage from "../src/app/privacy/page";
import sitemap from "../src/app/sitemap";
import GeneralTermsPage from "../src/app/terms/page";
import { apps, routes } from "../src/lib/apps";
import { downloadLink, hasAccepted, TERMS_DATE } from "../src/lib/apps/legal";
import { planPages, publishedPlanApps } from "../src/lib/plans/legal";
import { prisma } from "../src/lib/prisma";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

// The InziteAudio pages and the sitemap ask which address they are on
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "headers", async () => new Headers({ host: "apps.inzite.com" }));

beforeEach(async () => {
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
});
after(() => prisma.$disconnect());

const team = (more: object = {}) =>
  prisma.plan.create({
    data: {
      app: "pecc", tier: "team", name: "Team", includedUsers: 3, maxUsers: 5, monthlyPence: 2000, yearlyPence: 20000,
      extraUserMonthlyPence: 550, extraUserYearlyPence: 5500, sortOrder: 2, isOnSale: true, ...more,
    },
  });

type Page = typeof TermsPage;
/** The page's words, without the markup. */
const read = async (page: Page, slug = "pecc") =>
  renderToStaticMarkup(await page({ params: Promise.resolve({ slug }) })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
// What the sitemap adds for them. The sitemap itself needs a request, to know which address it is on.
const sitemapUrls = async () => (await planPages()).map((entry) => entry.url);
const missing = (page: Page, slug = "pecc") => assert.rejects(read(page, slug), (err: { digest?: string }) => !!err.digest?.endsWith(";404"));

test("a download needs the terms of today, not none or old ones", () => {
  const site = "https://apps.inzite.com";
  assert.ok(hasAccepted(site + downloadLink("/audio")));
  assert.ok(downloadLink("").startsWith("/download?"));
  for (const rest of ["", "?accept=", "?accept=yes", "?accept=2020-01-01", `?other=${TERMS_DATE}`]) assert.equal(hasAccepted(`${site}/audio/download${rest}`), false, rest);
});

test("the terms and the privacy policy have an address", () => {
  const { rewrites } = routes({ ...apps.inziteaudio, host: undefined });
  for (const page of ["terms", "privacy"]) assert.ok(rewrites.some((r) => r.source === `/audio/${page}`), page);
});

test("a plan app’s terms and privacy policy are reached under its path and under /apps", async () => {
  const { beforeFiles } = (await nextConfig.rewrites!()) as { beforeFiles: { source: string; destination: string }[] };
  for (const page of ["terms", "privacy"]) {
    for (const source of [`/pecc/${page}`, `/apps/pecc/${page}`]) {
      assert.equal(beforeFiles.find((r) => r.source === source)?.destination, `/plans/pecc/${page}`, source);
    }
  }
});

test("neither page is there until a plan is on sale", async () => {
  for (const page of [TermsPage, PrivacyPage]) await missing(page);
  await team({ isOnSale: false });
  for (const page of [TermsPage, PrivacyPage]) await missing(page);
  assert.deepEqual(await publishedPlanApps(), []);
  assert.ok(!(await sitemapUrls()).some((url) => url.includes("/pecc/")));
});

test("with a plan on sale both pages and their sitemap entries are there", async () => {
  await team();
  assert.deepEqual((await publishedPlanApps()).map((a) => a.slug), ["pecc"]);
  const urls = await sitemapUrls();
  for (const page of ["terms", "privacy"]) assert.ok(urls.includes(`https://apps.inzite.com/pecc/${page}`), page);
});

test("licence apps and unknown names have no plan pages", async () => {
  await team();
  for (const page of [TermsPage, PrivacyPage]) for (const slug of ["inziteaudio", "nothing", "constructor"]) await missing(page, slug);
});

test("the terms say what the plans cost and how they are billed, changed and ended", async () => {
  await team();
  await team({ tier: "solo", name: "Solo", includedUsers: 1, maxUsers: 1, monthlyPence: 900, yearlyPence: null, extraUserMonthlyPence: null, extraUserYearlyPence: null, sortOrder: 1 });
  await team({ tier: "large", name: "Large", includedUsers: 20, maxUsers: 50, monthlyPence: 99900, sortOrder: 3 });
  await team({ tier: "old", name: "Withdrawn", isOnSale: false, sortOrder: 4 });
  const text = await read(TermsPage);
  for (const words of [
    "Solo: 1 user. £9 + VAT a month. No extra users.",
    "Team: 3 users included. £20 + VAT a month or £200 + VAT a year. Each extra user is £5.50 + VAT a month or £55 + VAT a year, up to 5 users in all.",
    "Large: by agreement",
    "before VAT",
    "renews automatically",
    "shortest period is one month",
    "pro rata",
    "at the end of the paid period",
    "no refund or credit",
    "at least 30 days before your next renewal",
    "locked",
    "90 days",
    "30 and 7 days before",
    "customer portal",
    "Enterprise",
    "more than 5 users",
  ]) assert.ok(text.includes(words), words);
  assert.ok(!text.includes("Withdrawn"));
  assert.ok(!text.includes("£999"), "a plan that is not self-service shows no price");
});

test("the terms speak of a trial only when there is one", async () => {
  await team();
  assert.doesNotMatch(await read(TermsPage), /trial/i);
  await prisma.planApp.create({ data: { app: "pecc", trialDays: 14 } });
  const text = await read(TermsPage);
  assert.match(text, /free trial of 14 days/);
  assert.match(text, /once for each organisation/);
});

test("the privacy policy names Stripe, what the app sends and the deletion after a lock", async () => {
  await team();
  const text = await read(PrivacyPage);
  for (const words of ["Stripe", "organisation’s ID", "email address", "90 days"]) assert.ok(text.includes(words), words);
});

test("another plan app gets the same pages from its own plans", async () => {
  apps.other = { ...apps.pecc, slug: "other", name: "Another App", path: "/another" };
  try {
    await team({ app: "other", name: "Crew" });
    const text = await read(TermsPage, "other");
    assert.match(text, /Another App/);
    assert.match(text, /Crew/);
    assert.doesNotMatch(text, /PE-CC/);
    await missing(TermsPage, "pecc");
  } finally {
    delete apps.other;
  }
});

const COMPANY_NUMBER = /number 09266996/;
/** A page with no parameters: its markup, and its words without it. */
async function page(render: () => React.ReactNode | Promise<React.ReactNode>) {
  const html = renderToStaticMarkup(await render());
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}
const has = (text: string, words: string[]) => words.forEach((w) => assert.ok(text.includes(w), w));
const lacks = (text: string, words: string[]) => words.forEach((w) => assert.ok(!text.includes(w), w));
const links = (html: string, href: string) => assert.ok(html.includes(`href="${href}"`), href);
/** Words that now belong to the general pages only. */
const GENERAL_TERMS = ["09266996", "limits our responsibility for death or injury", "losses neither of us could have expected", "law of England and Wales"];
const GENERAL_PRIVACY = ["09266996", "Railway for hosting", "record technical details", "Cloudflare Turnstile", "never reach this site and", "Information Commissioner", "We never sell your information", "Messages for as long as"];

test("the general terms say who we are, how to reach us, the limits, the law and that app terms win", async () => {
  const { html, text } = await page(GeneralTermsPage);
  assert.match(text, COMPANY_NUMBER);
  has(text, [...GENERAL_TERMS, "Lynton House", "add to these and win where they differ", "If we change these terms, we will put the new ones here", "Last changed on"]);
  links(html, "/contact");
  links(html, "/privacy");
});

test("the general privacy policy names the company, Stripe and Stripe Tax, and the rights", async () => {
  const { html, text } = await page(GeneralPrivacyPage);
  assert.match(text, COMPANY_NUMBER);
  has(text, ["Stripe is our payment processor", "Stripe Tax", "Railway for hosting", "Cloudflare Turnstile", "legitimate interests", "Your rights", "ico.org.uk", "wins where they differ", "Last changed on"]);
  links(html, "/contact");
  links(html, "https://stripe.com/privacy");
});

test("the InziteAudio pages link the general ones and keep only what is about the app", async () => {
  const terms = await page(AudioTermsPage), privacy = await page(AudioPrivacyPage);
  links(terms.html, "/terms");
  links(privacy.html, "/privacy");
  lacks(terms.text, GENERAL_TERMS);
  lacks(privacy.text, GENERAL_PRIVACY);
  has(terms.text, ["these win for InziteAudio", "Renewal and price", "The most we will pay in total", "accept them at your next download"]);
  has(privacy.text, ["this one wins for InziteAudio", "What the app sends", "The country cookie", "free trial stays"]);
});

test("a plan app’s pages link the general ones and keep only what is about the app", async () => {
  await team();
  for (const [render, href, moved] of [[TermsPage, "/terms", GENERAL_TERMS], [PrivacyPage, "/privacy", GENERAL_PRIVACY]] as const) {
    const { html, text } = await page(() => render({ params: Promise.resolve({ slug: "pecc" }) }));
    links(html, href);
    has(text, ["for PE-CC"]);
    lacks(text, [...moved]);
  }
});

test("a plan app’s privacy policy says what the app itself holds, only if the app says", async () => {
  await team();
  const text = await read(PrivacyPage);
  has(text, ["What PE-CC itself holds", ...apps.pecc.privacyAppData!]);
  const { privacyAppData } = apps.pecc;
  delete apps.pecc.privacyAppData;
  try {
    assert.doesNotMatch(await read(PrivacyPage), /itself holds/);
  } finally {
    apps.pecc.privacyAppData = privacyAppData;
  }
});

test("an app on its own address links the general pages on this one", async () => {
  await team();
  apps.pecc.host = "pecc.example.com";
  try {
    for (const [render, href] of [[TermsPage, "terms"], [PrivacyPage, "privacy"]] as const) {
      const { html } = await page(() => render({ params: Promise.resolve({ slug: "pecc" }) }));
      links(html, `https://apps.inzite.com/${href}`);
    }
  } finally {
    delete apps.pecc.host;
  }
});

test("the sitemap lists the general pages", async () => {
  const urls = (await sitemap()).map((entry) => entry.url.replace(/^https?:\/\/[^/]+/, ""));
  has(urls.join(" ") + " ", [" /terms ", " /privacy "]);
});
