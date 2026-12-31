import { KaraokeDemo } from "../demos";
import { Landing, type Pitch } from "../landing";
import { landingMetadata } from "../metadata";

export const generateMetadata = () =>
  landingMetadata({
    title: "InziteAudio: karaoke and vocal remover for Mac, live",
    about: "Take the vocals out of songs on your Mac while they play, in Spotify, Apple Music or your browser, and change the key to suit your voice.",
    path: pitch.path,
    share: pitch.share,
    shareAlt: "InziteAudio: take out the singer, take the mic",
    keywords: ["karaoke Mac app", "vocal remover Mac", "remove vocals from a song", "Spotify karaoke Mac", "change the key of a song", "stem splitter", "backing tracks"],
  });

/** For those who come to sing or play along. */
const pitch: Pitch = {
  path: "/karaoke",
  share: "share-karaoke.jpg",
  title: <>Take out the singer. <span className="text-(--ia-accent)">Take the mic.</span></>,
  intro: "InziteAudio fades the vocals out of the music on your Mac while it plays. No special karaoke versions to hunt for: play a song in Spotify, Apple Music or your browser, pull down one fader, and sing.",
  picture: "mixer",
  demo: {
    title: "Your turn to sing",
    text: "Press play, then choose Karaoke. The singing goes and the band plays on. Or pull the voice down halfway, for some company.",
    player: <KaraokeDemo />,
    credit: "“Paper Lanterns”, a song we made with AI for this page. InziteAudio took it apart with Demucs, fine-tuned, a model that is a separate, free download. Prefer to keep the backing singers? There are karaoke models that take out only the lead. How well it works differs from song to song.",
  },
  promises: [
    ["In your key", "Too high? Move the song up or down by up to six semitones while it plays. The speed stays just as it was."],
    ["As much singer as you need", "All the way out for the brave. A little left in to lead you through the verse. Or the voice alone, to learn how they do it."],
    ["Smooth enough for a party", "Bring the singer back for the chorus and out again without a gap or a click. The fader moves, the music doesn’t stop."],
  ],
  chapters: [
    {
      title: "Know what comes next",
      text: "See the key, the tempo and the chords while the song plays, bar by bar, with a light that flashes on the beat. Pick up a guitar and play along. Every song you hear is kept as a chart for the next time.",
      note: "Chords are worked out by listening. Expect a good sketch rather than a perfect score.",
      picture: "songs",
    },
    {
      title: "Be the whole band, or miss one out",
      text: "The AI Mixer has a fader for each part. Drop the drums and play them yourself, solo the bass to learn the line, and add compression and reverb to the voice.",
      more: ["A mixing desk for the room", "Every app gets a strip with a fader, a ten-band equaliser, filters, balance and width. Keep a scene for the party and one for practice, and change over with one click."],
      note: "With an AI model the sound is one to three seconds late, so pictures and lyrics in other apps run ahead of it.",
      picture: "mixer",
      namesModels: true,
    },
    {
      title: "Tuned to your instrument",
      text: "InziteAudio finds the exact tuning of each song and can move it to yours: 440 Hz for the piano in the corner, 432 Hz if you like it lower. It sets it once for each song and holds it there.",
      picture: "dashboard",
    },
  ],
  features: [
    ["Make backing tracks", "Drop in your own songs or whole folders and save copies without the vocals, or every part as a file of its own."],
    ["Practice mode", "Slow a track down to half speed at the same pitch, and repeat the line that keeps catching you out."],
    ["Hands on the faders", "Link the faders and knobs of a MIDI controller to those on the screen, and run the night like a sound engineer."],
    ["Crossfader", "Blend from one app to another between singers, each side with its own high-pass and low-pass filter."],
    ["App by app", "Take the singer out of the music and leave everything else on your Mac as it is."],
    ["Remembers songs", "Songs from Spotify or Apple Music that it has heard before come with their tuning and chords from the start."],
    ["Compare", "Hear the untouched song at the same loudness, with one click."],
    ["Quiet in the menu bar", "Close the window and it goes on working, so the lyrics can have the screen."],
    ["Shortcuts", "Keyboard shortcuts that work in every app, and links for Apple Shortcuts."],
  ],
  questions: [
    ["Does it show the lyrics?", "No. Many music apps do, so keep yours open beside it. With an AI model the sound is one to three seconds later than those lyrics. With the voice separation built into macOS it is much closer."],
    ["Does it need a microphone?", "No, and it doesn’t play yours. Sing out loud in the room, or use your own microphone and speaker."],
    ["Will the singer be gone completely?", "Often nearly, sometimes not. It depends on the song and the model. Strong echo on a voice can leave a trace."],
    ["May I use it in public?", "Your music service’s terms and the rights in each song still apply. InziteAudio doesn’t change those."],
  ],
  other: { path: "", title: "Curious about 432 Hz?", text: "The same app retunes everything you hear from 440 Hz to 432 Hz, live and song by song." },
};

export default async function KaraokePage({ searchParams }: { searchParams: Promise<{ country?: string | string[] }> }) {
  const { country } = await searchParams;
  return <Landing pitch={pitch} query={typeof country === "string" ? country : undefined} />;
}
