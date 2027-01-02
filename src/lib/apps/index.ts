/**
 * What a licence renews at: the full price on the day it was bought, the app's price at the
 * time, or whichever of them is lower. See payments/renewal-price.ts.
 */
export const RENEWAL_PRICES = ["bought", "current", "lower"] as const;
export type RenewalPrice = (typeof RENEWAL_PRICES)[number];

/** What an app is sold for. The admin panel can change these; `withTerms` has the current ones. */
export interface Terms {
  /** For one licence, in pence; null until it is decided. */
  pricePence: number | null;
  /** Free time after first use. */
  trialDays: number;
  /** How long one payment lasts. */
  licenceDays: number;
  /** Computers one licence works on at a time. */
  maxDevices: number;
  /** "bought" unless set. */
  renewalPrice?: RenewalPrice;
}

/**
 * The apps sold here, all by Inzite Ltd. A "licence" app has a page, downloads and licences: adding one
 * takes an entry here and a page in src/app/apps/<slug>. A "plan" app is a web app with its own
 * accounts, sold as plans (src/lib/plans); it has none of those, so its licence fields are empty.
 */
export interface AppInfo extends Terms {
  slug: string;
  name: string;
  kind: "licence" | "plan";
  /** Where its pages are on this site. */
  path: string;
  /** Its own address, if it has one: everything then leads there. Add it to the Railway service first. */
  host?: string;
  /** Its pages that a visitor may be sent to first, below its address. */
  landings?: { name: string; page: string }[];
  tagline: string;
  version: string;
  requires: string;
  /** Apple has checked it, so macOS opens it without a warning. Until then its page explains what to do. */
  isRegistered: boolean;
  /**
   * Copies up to this build don't show the site their trial or licence, so this is the newest
   * they are given. Later builds are only for computers with one that runs. Never raise it.
   */
  lastOpenBuild: number;
  /** The public half of the key its updates are signed with, as the app has it. Without it none can be uploaded. */
  updateKey?: string;
  /** The start of its licence keys. */
  keyPrefix: string;
  /**
   * Plan apps: what the app itself stores about people and every outside service its code sends data
   * to, as plain sentences for its privacy policy. Write both from the app's code; one needs the other.
   */
  privacy?: { holds: string[]; sharedWith: string[] };
}

export const apps: Record<string, AppInfo> = {
  inziteaudio: {
    slug: "inziteaudio",
    name: "InziteAudio",
    kind: "licence",
    path: "/audio",
    host: "audio.inzite.com",
    landings: [{ name: "432 Hz page", page: "" }, { name: "Karaoke page", page: "/karaoke" }],
    tagline: "Music on your Mac at 432 Hz, or without the singer",
    version: "1.0.4",
    lastOpenBuild: 105,
    updateKey: "mAIxxxRj8fu+9Bhy9/BJFJfwA8PGrmUKp2VLWGn3NdM=",
    isRegistered: false,
    requires: "macOS 14.2 or later, Apple silicon",
    trialDays: 7,
    licenceDays: 365,
    maxDevices: 2,
    pricePence: 999,
    keyPrefix: "IA",
  },
  pecc: {
    slug: "pecc",
    name: "PE-CC",
    kind: "plan",
    path: "/pecc",
    tagline: "Plans for PE-CC, a web app",
    version: "",
    lastOpenBuild: 0,
    isRegistered: false,
    requires: "",
    trialDays: 0,
    licenceDays: 365,
    maxDevices: 1,
    pricePence: null,
    keyPrefix: "",
    privacy: {
      holds: [
          "For each member: name, email address, password (kept only in scrambled form), role in the organisation, when they last signed in and how they arranged their dashboard.",
        "For sign-ins: the IP address and browser of each session, and counts of failed attempts by IP address or email address.",
        "For invitations, password resets and access tokens: the email address invited, who invited them, each token’s name and when it was last used. The secret parts are kept only in scrambled form.",
        "About the companies your organisation researches, and the people at them: names of founders, chief executives and directors, with roles, ages or years of birth and time in post (some from the Companies House register), and research about them, such as background, ownership and the sources used.",
        "What your organisation puts in or has drafted: contacts (name, role, email address, phone number, LinkedIn and notes), records of calls, emails and meetings, notes, advisers (name, firm, region, email address, phone number and notes), letters, search settings and any access keys for other services, which are encrypted.",
        "A history of changes: who did what and when, earlier versions of company records, and logs of the research runs and of what they cost.",
        "If you ask for access to the demo: your name, company name, email address, anything else you write, and your IP address and browser.",
        "PE-CC uses AI models to research companies and to draft letters.",
      ],
      sharedWith: [
        "Railway, which hosts PE-CC and its database, so what PE-CC holds is kept there.",
        "Anthropic, whose AI models do research and drafting, unless your organisation gives that work to a local model: your research settings and instructions, what is being researched about companies and the people at them, the pages and scanned accounts read and, for a letter, the sender’s name and a brief on the company and its founder.",
        "If your organisation uses a local model, the Ollama server it runs on: the same research and drafting material (not scanned accounts), and the name, email address, organisation and session of the person asking.",
        "If a search service runs beside that server or is set up for your organisation: search terms, addresses of pages to read, and the same details of who is asking.",
        "If your organisation uses Ollama’s hosted search (ollama.com) for a local model’s research: the search terms.",
        "If your organisation uses Brave Search for a local model’s research: the search terms.",
        "DuckDuckGo, for a local model’s research when no other search answers: the search terms. The websites that research opens see which page was asked for.",
        "If your organisation uses Beauhurst: the names of companies being looked up.",
        "If your organisation uses OpenCorporates: the names or numbers of companies being looked up.",
        "If your organisation uses Crunchbase: the names of companies being looked up.",
        "If your organisation uses Creditsafe: the names or numbers of companies being looked up, and the sign-in for the Creditsafe account.",
        "Companies House: the names and numbers of companies being looked up, and the names of directors and officers searched for.",
        "The Companies Registration Office (Ireland), for Irish companies: company names and numbers, and the CRO sign-in if your organisation uses one.",
        "The public registers of Norway (Brønnøysund), France (Recherche d’entreprises), Czechia (ARES) and Finland (PRH), and the GLEIF legal entity index: the names and numbers of companies being looked up.",
        "Contracts Finder (UK) and TED (EU): company names, to find contracts they have won.",
        "If email is set up, Resend: your email address and the message, when PE-CC emails you a link to reset your password.",
        "If the bot check is switched on, Cloudflare Turnstile: it checks details of your browser on the password reset and demo request forms.",
      ],
    },
  },
};

/** "£9.99", or "£10" for whole pounds. */
export function priceText(pence: number | null): string | null {
  return pence === null ? null : `£${pence % 100 ? (pence / 100).toFixed(2) : pence / 100}`;
}

/** "a year", "2 years" or "30 days". */
export function length(days: number): string {
  const [n, unit] = days % 365 === 0 ? [days / 365, "year"] : [days, "day"];
  return n === 1 ? `a ${unit}` : `${n} ${unit}s`;
}

export function findApp(slug: unknown): AppInfo | undefined {
  return typeof slug === "string" && Object.hasOwn(apps, slug) ? apps[slug] : undefined;
}

/** The apps that are sold as licences. Anything to do with pages, downloads or keys is only for these. */
export const licenceApps = () => Object.values(apps).filter((a) => a.kind === "licence");

/** The web apps sold as plans (src/lib/plans). */
export const planApps = () => Object.values(apps).filter((a) => a.kind === "plan");

export function findPlanApp(slug: unknown): AppInfo | undefined {
  const app = findApp(slug);
  return app?.kind === "plan" ? app : undefined;
}

export function findLicenceApp(slug: unknown): AppInfo | undefined {
  const app = findApp(slug);
  return app?.kind === "licence" ? app : undefined;
}

export const SITE = "https://apps.inzite.com";
const pages = ["", "/karaoke", "/buy", "/buy/thanks", "/support", "/download", "/terms", "/privacy", "/key/:token"];

export function appOnHost(host: string | null, among = Object.values(apps)): AppInfo | undefined {
  const name = host?.toLowerCase().split(":")[0];
  return name ? among.find((a) => a.host === name) : undefined;
}

/** Where the terms or privacy policy for every app are, as seen from the app's pages: on its own address, "/terms" is the app's. */
export const generalPage = (app: AppInfo, page: "/terms" | "/privacy") => (app.host ? SITE + page : page);

/** Where its first page is, for links from elsewhere. */
export const appUrl = (app: AppInfo) => (app.host ? `https://${app.host}` : `${SITE}${app.path}`);

/** The links a code can be given out with: each of the app's landing pages, and straight to the price. */
export const codeLinks = (app: AppInfo, code: string): [name: string, url: string][] => {
  const query = `?code=${encodeURIComponent(code)}`;
  return [
    ...(app.landings ?? []).map(({ name, page }): [string, string] => [name, `${appUrl(app)}${page || (app.host ? "/" : "")}${query}`]),
    ["Buy page", `${appUrl(app)}/buy${query}#buy`],
  ];
};

interface Route { source: string; destination: string; has?: Host; missing?: Host }
type Host = { type: "host"; value: string }[];

/**
 * A plan app's terms and privacy policy, which one route serves for all of them
 * (src/app/plans/[slug]): under the app's path, and under /apps/<slug>, which apps link to.
 */
export function planRewrites({ path, slug }: AppInfo): Route[] {
  return [path, `/apps/${slug}`].flatMap((start) =>
    ["/terms", "/privacy"].map((page) => ({ source: start + page, destination: `/plans/${slug}${page}` })),
  );
}

/**
 * How an app's pages are reached, for next.config.ts: under its path on this site or, as soon
 * as it has a `host`, only there, with everything else leading to it for good, so that search
 * engines move what they know of the old address to the new one.
 */
export function routes({ host, path, slug }: AppInfo): { rewrites: Route[]; redirects: (Route & { permanent: boolean })[] } {
  const inside = `/apps/${slug}`, permanent = false as const;
  if (!host) {
    return {
      rewrites: pages.map((page) => ({ source: path + page, destination: inside + page })),
      redirects: pages.map((page) => ({ source: inside + page, destination: path + page, permanent })),
    };
  }
  const own: Host = [{ type: "host", value: host.replaceAll(".", "\\.") }];
  return {
    rewrites: pages.map((page) => ({ source: page || "/", has: own, destination: inside + page })),
    redirects: pages.flatMap((page) => [
      { source: inside + page, has: own, destination: page || "/", permanent },
      ...[inside, path].map((start) => ({ source: start + page, missing: own, destination: `https://${host}${page || "/"}`, permanent: true })),
    ]),
  };
}
