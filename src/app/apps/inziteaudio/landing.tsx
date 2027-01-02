import { Steps } from "./first-opening";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { apps, appUrl, length } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { withTerms } from "@/lib/apps/terms";
import { jsonForScript } from "@/lib/json-script";
import { currentVersion } from "@/lib/releases";
import { visitorsCode } from "./visitors-code";
import { CountryPrice } from "./country-price";
import { DownloadButton } from "./download-button";
import { filmed, films } from "./films";
import band from "./pictures/band.webp";
import bandLight from "./pictures/band-light.webp";
import dashboard from "./pictures/dashboard.webp";
import dashboardLight from "./pictures/dashboard-light.webp";
import mixer from "./pictures/mixer.webp";
import mixerLight from "./pictures/mixer-light.webp";
import sing from "./pictures/sing.webp";
import singLight from "./pictures/sing-light.webp";
import songs from "./pictures/songs.webp";
import songsLight from "./pictures/songs-light.webp";

const pictures = {
  dashboard: { dark: dashboard, light: dashboardLight, alt: "The dashboard while a song plays: the source at 440 Hz, the output at 432 Hz, the key, the chords of each bar, the tempo and the spectrum" },
  mixer: { dark: mixer, light: mixerLight, alt: "The mixer with a strip for each app, and the AI Mixer with faders for vocals, drums, bass, guitar and piano" },
  sing: { dark: sing, light: singLight, alt: "The Sing page: the words with the one being sung lit up, the notes to hit with “Perfect!” above them, ten in a row, and faders for the song’s vocals and the microphone" },
  band: { dark: band, light: bandLight, alt: "An instrumental on the Sing page: a cartoon band of saxophone, guitar, drums, bass and keyboard on a stage with lights and a crowd, and the words “Singing in 30”" },
  songs: { dark: songs, light: songsLight, alt: "A song’s chords, bar by bar, with its key, tuning and tempo, and how each time it was sung went" },
};
type Picture = keyof typeof pictures;

/** One page for one kind of listener. Both tell of the whole app, each in its own order and words. */
export interface Pitch {
  path: string;
  /** The picture for shared links, in public/apps/inziteaudio. */
  share: string;
  title: React.ReactNode;
  /** What it is, in the words people search for. Above the title. */
  what: string;
  intro: string;
  /** The first thing to see. */
  film: keyof typeof films;
  /** The film of someone singing, further down in a section of its own. */
  singing?: { title: string; text: string };
  demo: { title: string; text: string; player: React.ReactNode; credit: string };
  promises: [string, string][];
  /** Each with a picture. The first of them is on a band of its own. */
  chapters: { title: string; text: string; more?: [string, string]; note?: string; picture: Picture; namesModels?: boolean }[];
  features: [string, string][];
  questions: [string, string][];
  other: { path: string; title: string; text: string; link: string };
}

/** Loads nothing but its picture until it is played. */
function Film({ film: { file, poster, text, credit } }: { film: (typeof films)[keyof typeof films] }) {
  return (
    <figure>
      <video controls playsInline preload="none" poster={`/apps/inziteaudio/${poster}`} width={1920} height={1080} aria-label={`A film. ${text}`}
        className="block h-auto w-full rounded-xl bg-black shadow-2xl shadow-(color:--ia-shadow) ring-1 ring-(--ia-line-strong)">
        <source src={`/apps/inziteaudio/${file}`} type="video/mp4" />
      </video>
      <figcaption className="mt-3 text-sm leading-relaxed text-(--ia-faint)">{credit}</figcaption>
    </figure>
  );
}

/** The app as it looks on a dark or a light Mac, like the page. The one that isn't shown isn't loaded. */
function Window({ dark, light, alt, sizes }: { dark: StaticImageData; light: StaticImageData; alt: string; sizes: string }) {
  return (
    <div className="overflow-hidden rounded-xl bg-(--ia-window) shadow-2xl shadow-(color:--ia-shadow) ring-1 ring-(--ia-line-strong)">
      <div aria-hidden className="flex h-7 items-center gap-1.5 px-3">
        <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" /><i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" /><i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
      </div>
      <Image src={dark} alt={alt} sizes={sizes} className="ia-dark h-auto w-full" />
      <Image src={light} alt={alt} sizes={sizes} className="ia-light h-auto w-full" />
    </div>
  );
}

const specs: [string, string][] = [
  ["Mac", "Any Mac with Apple silicon (M1 or later). Intel Macs and virtual Macs are not supported."],
  ["System", "macOS 14.2 or later. The AI Mixer’s larger models need macOS 15."],
  ["Memory", "8 GB. For the AI Mixer with larger models we suggest 16 GB."],
  ["Delay", "About 0.11 s. A shorter one for video, about half as long, can be chosen for each app."],
  ["Works with", "Any app that plays sound through macOS. Song names, song changes, play buttons and live lyrics: Spotify and Apple Music."],
  ["AI Mixer", "macOS’s own voice separation is built in. Bigger models by other people are a separate, free download."],
  ["Singing", "Switched on in Settings. Live lyrics need macOS 26 or later and Apple’s free language model. The notes, the score and the instruments need one of the AI models for the AI Mixer."],
  ["Detection", "Tuning, key, tempo, time signature and chords, live. These are estimates and can be wrong."],
  ["Mixer", "For each app and the master: volume, mute, ten-band equaliser, filters, balance, stereo width, limiter. Solo, scenes and undo."],
  ["Files", "Reads the audio formats macOS reads. Saves Apple Lossless, with titles and artwork, or WAV."],
  ["Updates", "The app looks for a new version once a day and installs it when you click. You can switch that off."],
  ["Appearance", "Light and dark, following your Mac."],
  ["Permission", "macOS asks once whether InziteAudio may record system audio. It needs that to hear what it converts. It asks for the microphone only if you turn that on to sing."],
];

// Until the app is signed with an Apple developer account.
const FIRST_OPENING =
  "Drag InziteAudio onto Applications and open it from there. macOS will say “InziteAudio” Not Opened, because this early version isn’t registered with Apple yet. Click Done, not Move to Bin. Open System Settings, then Privacy & Security, scroll down to Security and click Open Anyway beside InziteAudio, then confirm with your password or Touch ID. You do this once. When macOS then asks to let InziteAudio record audio, click Allow: it needs that to hear your music. If you would rather wait for the registered version, that is fine too.";

const shared: [string, string][] = [
  ["How do I open it the first time?", FIRST_OPENING],
  ["What do I have to download for the AI Mixer?", "Nothing to begin with: removing or isolating the voice works at once, with what is built into macOS. The bigger models you see here, such as Demucs and RoFormer, are a separate download. They are free, are made by other people under their own terms, and are for experimental use only. The app’s Settings link to their pages, and you add the file you get there."],
  ["Does my music leave my Mac?", "No. Everything is worked out on your Mac. To check your licence, the app sends the licence key, its version and a number made from your Mac’s hardware that doesn’t say whose it is. Once a day it asks whether there is a new version."],
  ["Do I need to be online?", "Once to start the free trial, and about every two weeks with a licence."],
  ["What happens after the trial?", "Your music simply plays as it did before, until you add a licence."],
];

/** Wherever models are shown or named. */
function ModelsNotice() {
  return (
    <p className="mt-6 rounded-xl border border-(--ia-line-strong) p-4 text-sm leading-relaxed text-(--ia-soft)">
      <strong className="text-(--ia-text)">AI models are a separate, free download.</strong> The models shown or named here don’t come with InziteAudio. Other people make them, each with its own terms, and they are for experimental use only. The app links to their pages.
    </p>
  );
}

/** `typed`: a partner's code or an offer's, from the address. One that isn't known changes nothing here. */
export async function Landing({ pitch, query, typed }: { pitch: Pitch; query?: string; typed?: string | string[] }) {
  const app = await withTerms(apps.inziteaudio), home = await basePath(app), code = await visitorsCode(typed, app), kept = code ? `?code=${encodeURIComponent(code.code)}` : "";
  const price = app.pricePence === null ? null : (app.pricePence / 100).toFixed(2);
  const questions = [...pitch.questions, ...shared], page = appUrl(app) + pitch.path, file = (name: string) => new URL(`/apps/${app.slug}/${name}`, page).href;
  const publisher = { "@type": "Organization", name: "Inzite Ltd", url: "https://inzite.com" };
  const shown = [films[pitch.film], ...(pitch.singing ? [films.karaoke] : [])];
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        // The same app on both pages
        "@id": `${appUrl(app)}#app`,
        name: app.name,
        alternateName: pitch.what,
        description: pitch.intro,
        applicationCategory: "MultimediaApplication",
        operatingSystem: "macOS 14.2 or later",
        processorRequirements: "Apple silicon",
        softwareVersion: await currentVersion(app),
        url: page,
        downloadUrl: `${appUrl(app)}/download`,
        image: file("icon-512.png"),
        screenshot: file(pitch.share),
        featureList: pitch.features.map(([title]) => title),
        publisher,
        ...(price === null ? {} : {
          offers: {
            "@type": "Offer", price, priceCurrency: "GBP", description: `A licence for ${length(app.licenceDays)}, after ${length(app.trialDays)} free`,
            priceSpecification: { "@type": "UnitPriceSpecification", price, priceCurrency: "GBP", valueAddedTaxIncluded: false },
          },
        }),
      },
      ...shown.map(({ file: film, poster, seconds, name, text }) => ({ "@type": "VideoObject", name, description: text, thumbnailUrl: file(poster), contentUrl: file(film), uploadDate: filmed, duration: `PT${seconds}S` })),
      // What search engines call the site. Only an address of its own can have a name.
      ...(app.host && !pitch.path ? [{ "@type": "WebSite", name: app.name, url: `${appUrl(app)}/`, publisher }] : []),
      ...(pitch.path ? [{ "@type": "BreadcrumbList", itemListElement: [[app.name, appUrl(app)], [pitch.what, page]].map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) }] : []),
      { "@type": "FAQPage", mainEntity: questions.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) },
    ],
  };
  return (
    <main>
      {/* The largest thing at the top of the page. React puts it in the head. */}
      <link rel="preload" as="image" href={`/apps/${app.slug}/${films[pitch.film].poster}`} fetchPriority="high" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }} />

      <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:pt-16">
        <h1 className="max-w-4xl text-balance text-5xl font-bold leading-[1.03] tracking-tight sm:text-7xl"><span className="mb-4 block text-lg font-semibold tracking-normal text-(--ia-accent) sm:text-xl">{pitch.what}</span> {pitch.title}</h1>
        <p className="mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-(--ia-soft) sm:text-xl">{pitch.intro}</p>
        {code && (
          <p role="status" className="mt-6 max-w-2xl rounded-xl border border-(--ia-accent) px-4 py-3 leading-relaxed">
            Code <strong>{code.code}</strong>{code.firstPence < app.pricePence! ? ` takes ${Math.round(100 * (1 - code.firstPence / app.pricePence!))}% off your first payment` : " is noted"}. Try the app first if you like, and enter the code when you buy, or <Link href={`${home}/buy${kept}#buy`} className="text-(--ia-accent) underline underline-offset-4">buy now</Link>.
          </p>
        )}
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <DownloadButton app={app} />
          <p className="text-sm leading-relaxed text-(--ia-faint)">
            Free for {length(app.trialDays)}. No account, no card.<br />{app.requires}<br />
            <a href="#first-opening" className="underline underline-offset-2 hover:text-(--ia-text)">Opening it the first time takes one extra step</a>
          </p>
        </div>
        <div className="mt-14"><Film film={films[pitch.film]} /></div>
      </section>

      <section id="demo" className="scroll-mt-8 bg-(--ia-band)">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-2">
          <div>
            <h2 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">{pitch.demo.title}</h2>
            <p className="mt-4 max-w-md leading-relaxed text-(--ia-soft)">{pitch.demo.text}</p>
          </div>
          <div>
            {pitch.demo.player}
            <p className="mt-6 max-w-md text-sm leading-relaxed text-(--ia-faint)">{pitch.demo.credit}</p>
          </div>
        </div>
      </section>

      {pitch.singing && (
        <section id="film" className="mx-auto max-w-6xl scroll-mt-8 px-5 pt-24">
          <h2 className="text-balance text-4xl font-bold tracking-tight">{pitch.singing.title}</h2>
          <p className="mb-10 mt-5 max-w-2xl text-lg leading-relaxed text-(--ia-soft)">{pitch.singing.text} <Link href={`${home}/karaoke${kept}`} className="text-(--ia-accent) underline underline-offset-4">More about singing</Link></p>
          <Film film={films.karaoke} />
        </section>
      )}

      <section id="features" className="mx-auto max-w-6xl scroll-mt-8 px-5 py-24">
        <div className="grid gap-12 md:grid-cols-3">
          {pitch.promises.map(([title, text]) => (
            <div key={title}>
              <h2 className="text-balance text-2xl font-bold leading-snug tracking-tight">{title}</h2>
              <p className="mt-3 leading-relaxed text-(--ia-soft)">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {pitch.chapters.map((c, i) => (
        <section key={c.title} className={i % 2 ? "" : "bg-(--ia-band)"}>
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-24 lg:grid-cols-2">
            <div className={i % 2 ? "lg:order-2" : ""}>
              <h2 className="text-balance text-4xl font-bold tracking-tight">{c.title}</h2>
              <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">{c.text}</p>
              {c.more && <><h3 className="mt-10 text-2xl font-bold tracking-tight">{c.more[0]}</h3><p className="mt-3 leading-relaxed text-(--ia-soft)">{c.more[1]}</p></>}
              {c.note && <p className="mt-4 text-sm leading-relaxed text-(--ia-faint)">{c.note}</p>}
              {c.namesModels && <ModelsNotice />}
            </div>
            <Window {...pictures[c.picture]} sizes="(min-width: 1024px) 560px, 95vw" />
          </div>
        </section>
      ))}

      <section className="border-y border-(--ia-line)">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-4xl font-bold tracking-tight">And there is more</h2>
          <dl className="mt-10 grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {pitch.features.map(([title, text]) => (
              <div key={title}>
                <dt className="text-lg font-semibold">{title}</dt>
                <dd className="mt-1.5 leading-relaxed text-(--ia-soft)">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-10 gap-y-5 px-5 py-16">
        <div className="mr-auto max-w-xl">
          <h2 className="text-2xl font-bold tracking-tight">{pitch.other.title}</h2>
          <p className="mt-2 leading-relaxed text-(--ia-soft)">{pitch.other.text}</p>
        </div>
        <Link href={`${home}${pitch.other.path}${kept}` || "/"} className="rounded-full border border-(--ia-line-strong) px-6 py-3 font-semibold hover:border-(--ia-text) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{pitch.other.link}</Link>
      </section>

      <section id="specs" className="scroll-mt-8 bg-(--ia-band)">
        <div className="mx-auto max-w-6xl px-5 py-24">
          <h2 className="text-4xl font-bold tracking-tight">Tech specs</h2>
          <dl className="mt-10 divide-y divide-(--ia-line) border-y border-(--ia-line)">
            {specs.map(([name, text]) => (
              <div key={name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:gap-8">
                <dt className="font-semibold">{name}</dt>
                <dd className="leading-relaxed text-(--ia-soft)">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="licence" className="scroll-mt-8 bg-accent text-[#06181e]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 md:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 className="text-balance text-4xl font-bold tracking-tight">Try all of it for {length(app.trialDays)}</h2>
            <p className="mt-4 max-w-xl text-lg leading-relaxed">
              Nothing is held back in the trial, which starts when you first switch it on. After that, a licence for {length(app.licenceDays)} covers {app.maxDevices === 1 ? "one Mac" : `up to ${app.maxDevices} Macs`}.
            </p>
            <CountryPrice app={app} query={query} firstPence={code?.firstPence} renews={code?.renews} />
          </div>
          <div className="flex flex-col items-start gap-4 md:items-end">
            <Link href={code ? `${home}/buy${kept}#buy` : `${home}/buy`} className="rounded-full bg-[#0b222a] px-7 py-3.5 text-lg font-semibold text-white hover:bg-[#143a47] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0b222a]">Buy a licence</Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-5 py-24">
        <h2 className="text-4xl font-bold tracking-tight">Questions</h2>
        <div className="mt-8 divide-y divide-(--ia-line) border-y border-(--ia-line)">
          {questions.map(([question, answer]) => (
            <details key={question} id={answer === FIRST_OPENING ? "first-opening" : undefined} open={answer === FIRST_OPENING} className="group scroll-mt-8 py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {question}
                <span aria-hidden className="text-2xl leading-none text-(--ia-accent) transition-transform group-open:rotate-45 motion-reduce:transition-none">+</span>
              </summary>
              {answer === FIRST_OPENING ? <div className="max-w-2xl"><p className="mt-3 leading-relaxed text-(--ia-soft)">This early version isn’t registered with Apple yet, so macOS stops it until you say it may open. You do this once. If you would rather wait for the registered version, that is fine too.</p><Steps /></div> : <p className="mt-3 max-w-2xl leading-relaxed text-(--ia-soft)">{answer}</p>}
            </details>
          ))}
        </div>
        <div className="mt-14"><DownloadButton app={app} /></div>
      </section>
    </main>
  );
}
