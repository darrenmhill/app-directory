import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import nextConfig from "../next.config";
import PrivacyPage from "../src/app/plans/[slug]/privacy/page";
import TermsPage from "../src/app/plans/[slug]/terms/page";
import { apps, routes } from "../src/lib/apps";
import { downloadLink, hasAccepted, TERMS_DATE } from "../src/lib/apps/legal";
import { planPages, publishedPlanApps } from "../src/lib/plans/legal";
import { prisma } from "../src/lib/prisma";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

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
  for (const page of [TermsPage, PrivacyPage]) assert.match(await read(page), /Inzite Ltd, a company registered in England and Wales \(number 09266996\)/);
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
  for (const words of ["Stripe", "payment processor", "organisation’s ID", "email address", "90 days"]) assert.ok(text.includes(words), words);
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
