import type { Metadata } from "next";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { apps } from "@/lib/apps";
import { siteUrl } from "@/lib/site";
import { DownloadButton } from "./download-button";
import dashboard from "./pictures/dashboard.png";
import mixer from "./pictures/mixer.png";
import songs from "./pictures/songs.png";
import { PitchPlayer } from "./pitch-player";

const app = apps.inziteaudio;
const description = "InziteAudio retunes the music on your Mac from 440 Hz to 432 Hz as it plays, app by app, without changing its speed. Free for 24 hours.";

export const metadata: Metadata = {
  title: { absolute: "InziteAudio: hear your Mac at 432 Hz" },
  description,
  alternates: { canonical: `/apps/${app.slug}` },
  openGraph: { title: "InziteAudio: hear your Mac at 432 Hz", description, url: `/apps/${app.slug}`, images: [{ url: dashboard.src, width: dashboard.width, height: dashboard.height }] },
};

function Window({ picture, alt, priority = false, sizes }: { picture: StaticImageData; alt: string; priority?: boolean; sizes: string }) {
  return (
    <div className="overflow-hidden rounded-xl bg-[#1c1c1c] shadow-2xl shadow-black/50 ring-1 ring-white/15">
      <div aria-hidden className="flex h-7 items-center gap-1.5 px-3">
        <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" /><i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" /><i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
      </div>
      <Image src={picture} alt={alt} priority={priority} sizes={sizes} className="h-auto w-full" />
    </div>
  );
}

const promises = [
  ["The pitch moves. The tempo doesn’t.", "Every song keeps its length, its beat and its energy. Only the tuning changes, by about a third of a semitone."],
  ["Each song by its own tuning", "Not everything is recorded at exactly 440 Hz. InziteAudio listens, finds the tuning of the song that is playing, converts by just the right amount and then holds it there, so you never hear it slide."],
  ["App by app", "Convert your music and leave your calls alone. Tick the apps you want, or switch on the whole Mac. Each one is converted by itself, before anything is mixed together."],
];

const more = [
  ["Your own files", "Drop in tracks or whole folders. Each track gets one fixed conversion and is saved as a copy beside the original."],
  ["Practice mode", "Slow a track down to half speed at the same pitch, and repeat the part you are learning."],
  ["Any target", "432 Hz is the start. Choose any pitch, a different one for each app, or move the key by up to six semitones."],
  ["Remembers songs", "A song from Spotify or Apple Music that you have heard before starts in its own tuning at once."],
  ["Crossfader", "Blend two apps, each side with its own high-pass and low-pass filter."],
  ["MIDI controllers", "Turn a knob or push a fader on your desk and link it to one in the mixer."],
  ["Menu bar", "Close the window and it goes on working. The menu bar shows what it is doing."],
  ["Compare", "Hear the original at the same loudness, with one click."],
  ["Shortcuts", "Keyboard shortcuts that work in every app, and links for Apple Shortcuts."],
];

const specs: [string, string][] = [
  ["Mac", "Any Mac with Apple silicon (M1 or later). Intel Macs are not supported."],
  ["System", "macOS 14.2 or later. The AI Mixer’s larger models need macOS 15."],
  ["Memory", "8 GB. For the AI Mixer with larger models we suggest 16 GB."],
  ["Delay", "About 0.11 s. A shorter one for video, about half as long, can be chosen for each app."],
  ["Works with", "Any app that plays sound through macOS. Song names, song changes and play buttons: Spotify and Apple Music."],
  ["Detection", "Tuning, key, tempo, time signature and chords, live. These are estimates and can be wrong."],
  ["Mixer", "For each app and the master: volume, mute, ten-band equaliser, filters, balance, stereo width, limiter. Solo, scenes and undo."],
  ["Files", "Reads the audio formats macOS reads. Saves Apple Lossless, with titles and artwork, or WAV."],
  ["Permission", "macOS asks once whether InziteAudio may record system audio. It needs that to hear what it converts."],
];

const questions: [string, string][] = [
  ["Does it change the files or my playlists?", "No. It works on the sound on its way to your speakers. Your own files are only ever copied, never changed."],
  ["Does my music leave my Mac?", "No. Everything is worked out on your Mac. To check your licence, the app sends the licence key, its version and a number made from your Mac’s hardware that doesn’t say whose it is."],
  ["Do I need to be online?", "Once to start the free day, and about every two weeks with a licence."],
  ["Is 432 Hz better?", "That is for your ears to decide. Some people like the slightly lower, warmer sound. We don’t claim that it does anything for your health."],
  ["What does the AI Mixer need?", "It works out of the box with the voice separation that is built into macOS. For separate drums, bass, guitar and piano you add an AI model yourself. These come from their own authors, with their own terms, and are for experimental use only. None comes with the app."],
  ["What happens after 24 hours?", "Your music simply plays as it did before, until you add a licence."],
];

export default function InziteAudioPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: app.name,
    description,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "macOS 14.2 or later",
    softwareVersion: app.version,
    ...(siteUrl ? { url: `${siteUrl}/apps/${app.slug}` } : {}),
  };
  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:pt-16">
        <h1 className="max-w-4xl text-balance text-5xl font-bold leading-[1.03] tracking-tight sm:text-7xl">
          Your music, retuned to <span className="whitespace-nowrap text-accent">432 Hz</span>. Live.
        </h1>
        <p className="mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-[#b9cdd1] sm:text-xl">
          InziteAudio sits between your apps and your speakers and gently lowers the pitch of whatever is playing. Spotify, Safari, your own files. Same song, same speed, new tuning.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <DownloadButton app={app} />
          <p className="text-sm leading-relaxed text-[#8fa9ae]">
            Free for {app.trialHours} hours. No account, no card.<br />{app.requires}
          </p>
        </div>
        <div className="mt-14">
          <Window picture={dashboard} priority sizes="(min-width: 1152px) 1112px, 95vw" alt="The dashboard while a song plays: the source at 440 Hz, the output at 432 Hz, the key, the chords of each bar, the tempo and the spectrum" />
        </div>
      </section>

      <section className="bg-[#0f2d37]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-2">
          <div>
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Hear the difference</h2>
            <p className="mt-4 max-w-md leading-relaxed text-[#b9cdd1]">
              One chord at two tunings. Press play, then switch. It is a small step, 32 hundredths of a semitone. See if you can hear it.
            </p>
          </div>
          <PitchPlayer />
        </div>
      </section>

      <section id="features" className="mx-auto max-w-6xl scroll-mt-8 px-5 py-24">
        <div className="grid gap-12 md:grid-cols-3">
          {promises.map(([title, text]) => (
            <div key={title}>
              <h2 className="text-balance text-2xl font-bold leading-snug tracking-tight">{title}</h2>
              <p className="mt-3 leading-relaxed text-[#b9cdd1]">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[#0f2d37]">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-24 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <h2 className="text-balance text-4xl font-bold tracking-tight">A mixing desk for your whole Mac</h2>
            <p className="mt-5 text-lg leading-relaxed text-[#b9cdd1]">
              Every app gets its own strip: a fader, a ten-band equaliser, filters, balance and width. Bring up a podcast, turn down a browser tab, save it all as a scene and call it back with one click.
            </p>
            <h3 className="mt-10 text-2xl font-bold tracking-tight">Take a song apart while it plays</h3>
            <p className="mt-3 leading-relaxed text-[#b9cdd1]">
              The AI Mixer splits live music into its parts. Fade out the singer and it is karaoke. Solo the bass and learn the line.
            </p>
            <p className="mt-4 border-l-2 border-accent/60 pl-4 text-sm leading-relaxed text-[#8fa9ae]">
              Voice separation works out of the box. The parts shown here need an AI model that you add yourself, for experimental use only. No model comes with the app, and the sound is one to three seconds late with one.
            </p>
          </div>
          <Window picture={mixer} sizes="(min-width: 1024px) 560px, 95vw" alt="The mixer with a strip for each app, and the AI Mixer with faders for vocals, drums, bass, guitar and piano" />
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-24 lg:grid-cols-[1.1fr_1fr]">
        <div className="order-2 lg:order-1">
          <Window picture={songs} sizes="(min-width: 1024px) 560px, 95vw" alt="A song’s chords, bar by bar, with its key, tuning and tempo" />
        </div>
        <div className="order-1 lg:order-2">
          <h2 className="text-balance text-4xl font-bold tracking-tight">Play along with anything</h2>
          <p className="mt-5 text-lg leading-relaxed text-[#b9cdd1]">
            See the key, the tempo and the chords while you listen, bar by bar, with a light that flashes on the beat. Every song you hear is kept as a chart, so you can look it up later.
          </p>
          <p className="mt-4 text-sm leading-relaxed text-[#8fa9ae]">Chords are worked out by listening. Expect a good sketch rather than a perfect score.</p>
        </div>
      </section>

      <section className="border-y border-white/10">
        <dl className="mx-auto grid max-w-6xl gap-x-12 gap-y-10 px-5 py-20 sm:grid-cols-2 lg:grid-cols-3">
          {more.map(([title, text]) => (
            <div key={title}>
              <dt className="text-lg font-semibold">{title}</dt>
              <dd className="mt-1.5 leading-relaxed text-[#b9cdd1]">{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="specs" className="mx-auto max-w-6xl scroll-mt-8 px-5 py-24">
        <h2 className="text-4xl font-bold tracking-tight">Tech specs</h2>
        <dl className="mt-10 divide-y divide-white/10 border-y border-white/10">
          {specs.map(([name, text]) => (
            <div key={name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:gap-8">
              <dt className="font-semibold">{name}</dt>
              <dd className="leading-relaxed text-[#b9cdd1]">{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="licence" className="scroll-mt-8 bg-accent text-[#06181e]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 md:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 className="text-balance text-4xl font-bold tracking-tight">Try all of it for {app.trialHours} hours</h2>
            <p className="mt-4 max-w-xl text-lg leading-relaxed">
              Nothing is held back in the free day, which starts when you first switch it on. After that, one licence covers InziteAudio for a year on up to {app.maxDevices} Macs{app.price ? `, for ${app.price}` : ""}.
            </p>
          </div>
          <div className="flex flex-col items-start gap-4 md:items-end">
            <Link href={`/apps/${app.slug}/buy`} className="rounded-full bg-[#0b222a] px-7 py-3.5 text-lg font-semibold text-white hover:bg-[#143a47] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0b222a]">
              Buy a licence
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-5 py-24">
        <h2 className="text-4xl font-bold tracking-tight">Questions</h2>
        <div className="mt-8 divide-y divide-white/10 border-y border-white/10">
          {questions.map(([question, answer]) => (
            <details key={question} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {question}
                <span aria-hidden className="text-2xl leading-none text-accent transition-transform group-open:rotate-45 motion-reduce:transition-none">+</span>
              </summary>
              <p className="mt-3 max-w-2xl leading-relaxed text-[#b9cdd1]">{answer}</p>
            </details>
          ))}
        </div>
        <div className="mt-14"><DownloadButton app={app} /></div>
      </section>
    </main>
  );
}
