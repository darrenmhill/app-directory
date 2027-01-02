import { TuningDemo } from "./demos";
import { Landing, type Pitch } from "./landing";
import { landingMetadata } from "./metadata";

export const generateMetadata = () =>
  landingMetadata({
    title: "432 Hz converter for Mac, live with Spotify | InziteAudio",
    about: "Convert 440 Hz to 432 Hz in real time on your Mac. Works with Spotify, Apple Music, YouTube and any other app, at the same speed.",
    path: pitch.path,
    share: pitch.share,
    shareAlt: "InziteAudio: your music at 432 Hz, live",
    keywords: ["432 Hz converter", "440 Hz to 432 Hz", "432 Hz music", "432 Hz Mac app", "432 Hz Spotify", "retune music"],
  });

/** For those who come for the tuning. */
const pitch: Pitch = {
  path: "",
  share: "share-tuning.jpg",
  what: "440 Hz to 432 Hz converter for Mac",
  title: <>Your music, retuned to <span className="whitespace-nowrap text-(--ia-accent)">432 Hz</span>. Live.</>,
  intro: "InziteAudio sits between your apps and your speakers and gently lowers the pitch of whatever is playing. Spotify, Safari, your own files. Same song, same speed, new tuning.",
  film: "tuning",
  singing: { title: "New: sing along", text: "The words light up as they are sung, the notes come towards you, and at the end there is a score. It works with the songs you already play in Spotify or Apple Music." },
  demo: {
    title: "Hear the difference",
    text: "One song at two tunings. Press play, then switch while it plays. It is a small step, 32 hundredths of a semitone. See if you can hear it.",
    player: <TuningDemo />,
    credit: "“Paper Lanterns”, a song we made with AI for this page. InziteAudio converted it to 432 Hz. No AI model is needed for that.",
  },
  promises: [
    ["The pitch moves. The tempo doesn’t.", "Every song keeps its length, its beat and its energy. Only the tuning changes, by about a third of a semitone."],
    ["Each song by its own tuning", "Not everything is recorded at exactly 440 Hz. InziteAudio listens, finds the tuning of the song that is playing, converts by just the right amount and then holds it there, so you never hear it slide."],
    ["App by app", "Convert your music and leave your calls alone. Tick the apps you want, or switch on the whole Mac. Each one is converted by itself, before anything is mixed together."],
  ],
  chapters: [
    {
      title: "Shape the sound, not only the pitch",
      text: "Every app gets its own strip: a fader, a ten-band equaliser, filters, balance and width. Make your listening warmer, turn down a noisy browser tab, and save it all as a scene to call back with one click.",
      more: ["Listen inside the music", "The AI Mixer splits a song into its parts while it plays. Let the voice step back and follow the piano, or hear a singer alone, at 432 Hz."],
      note: "With an AI model the sound is one to three seconds late.",
      picture: "mixer",
      namesModels: true,
    },
    {
      title: "See what you are hearing",
      text: "Live dials show the tuning going in and coming out. Beside them are the key, the tempo and the chords, bar by bar, with a light that flashes on the beat. Every song you hear is kept as a chart.",
      note: "Tuning, key and chords are worked out by listening. They are good estimates and can be wrong.",
      picture: "songs",
    },
  ],
  features: [
    ["Any tuning you like", "432 Hz is the start. Choose any other pitch, a different one for each app, or move the key by up to six semitones, with or without converting."],
    ["Convert your collection", "Drop in tracks or whole folders. Each track gets one fixed conversion and is saved as a copy beside the original."],
    ["Remembers songs", "A song from Spotify or Apple Music that you have heard before starts in its own tuning at once."],
    ["Compare", "Hear the original at the same loudness, with one click, and judge for yourself."],
    ["Quiet in the menu bar", "Close the window and it goes on working. The menu bar shows what it is doing."],
    ["Crossfader", "Blend two apps, such as music and rain, each side with its own high-pass and low-pass filter."],
    ["Practice mode", "Slow a track down to half speed at the same pitch, and repeat the part you are learning."],
    ["MIDI controllers", "Turn a knob or push a fader on your desk and link it to one in the mixer."],
    ["Shortcuts", "Keyboard shortcuts that work in every app, and links for Apple Shortcuts."],
  ],
  questions: [
    ["How do I play Spotify at 432 Hz on a Mac?", "Tick Spotify in InziteAudio and press play. It finds the tuning of each song and lowers it to 432 Hz on the way to your speakers. Nothing changes in Spotify, and the speed stays the same. Apple Music works in the same way."],
    ["Does it work with YouTube and other websites?", "Yes. Tick your browser, or switch on the whole Mac. For video, choose the shorter delay for that app, so that the sound stays closer to the picture."],
    ["Can it convert MP3 files from 440 Hz to 432 Hz?", "Yes. Drop in tracks or whole folders. It reads the formats macOS reads, MP3 among them, and saves each as a copy in Apple Lossless or WAV."],
    ["Is 432 Hz better?", "That is for your ears to decide. Some people like the slightly lower, warmer sound. We don’t claim that it does anything for your health."],
    ["Does it change the files or my playlists?", "No. It works on the sound on its way to your speakers. Your own files are only ever copied, never changed."],
  ],
  other: { path: "/karaoke", title: "Here to sing?", text: "The same app takes the singer out of a song while it plays, shows the words and scores how you sing.", link: "Karaoke for Mac" },
};

export default async function InziteAudioPage({ searchParams }: { searchParams: Promise<{ country?: string | string[]; code?: string | string[] }> }) {
  const { country, code } = await searchParams;
  return <Landing pitch={pitch} query={typeof country === "string" ? country : undefined} typed={code} />;
}
