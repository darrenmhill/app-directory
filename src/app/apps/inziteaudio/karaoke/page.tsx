import { KaraokeDemo } from "../demos";
import { Landing, type Pitch } from "../landing";
import { landingMetadata } from "../metadata";

export const generateMetadata = () =>
  landingMetadata({
    title: "Karaoke and vocal remover for Mac, live | InziteAudio",
    about: "Remove the vocals from songs in Spotify, Apple Music or your browser as they play. Sing along with live lyrics, change the key and get a score.",
    path: pitch.path,
    share: pitch.share,
    shareAlt: "InziteAudio: take out the singer, take the mic",
    keywords: ["karaoke Mac app", "vocal remover Mac", "live lyrics Mac", "singing score app", "remove vocals from a song", "Spotify karaoke Mac", "change the key of a song", "stem splitter", "backing tracks"],
  });

/** For those who come to sing or play along. */
const pitch: Pitch = {
  path: "/karaoke",
  share: "share-karaoke.jpg",
  what: "Karaoke and live vocal remover for Mac",
  title: <>Take out the singer. <span className="text-(--ia-accent)">Take the mic.</span></>,
  intro: "InziteAudio fades the vocals out of the music on your Mac while it plays. No special karaoke versions to hunt for: play a song in Spotify, Apple Music or your browser, pull down one fader, and sing. New: live lyrics, the notes to hit, and a score at the end.",
  film: "karaoke",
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
      title: "Words, notes and a score",
      text: "InziteAudio listens to the song and writes the words down as it plays. Each lights up when it is sung, and the notes come towards you on their own lines. Hit them and they light up too.",
      more: ["See yourself get better", "At the end you see how much was in tune and on time. Every performance is kept with its song, so you can watch your score climb."],
      note: "Switch it on in Settings, under Sing. Lyrics need macOS 26 or later. The notes and the score need one of the free AI models. Words are worked out by listening, so some will be wrong. Double-click one to correct it, and it stays right.",
      picture: "sing",
    },
    {
      title: "Nobody singing? The band comes on",
      text: "In a long instrumental, a live band takes the stage. Each player follows its own part of the music: when the drums stop, the drummer rests. A countdown tells you when to sing again.",
      note: "The band needs one of the free AI models, which finds the instruments in the music.",
      picture: "band",
    },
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
      note: "With an AI model a song starts up to about ten seconds late while you sing, so that its words and notes are ready. Pictures and lyrics in other apps run ahead of it.",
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
    ["Your microphone in the mix", "Hear yourself along with the band, with a compressor and reverb of your own. Headphones with a wire work best."],
    ["Full screen", "Words and notes for the whole room, on a television if you like. The buttons hide until you move the mouse."],
    ["Instrumental breaks", "While nobody sings, the instruments in the song play along on the screen and count you back in."],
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
    ["How do I remove the vocals from a Spotify song on a Mac?", "Play the song in Spotify, switch on the AI Mixer in InziteAudio and pull down the vocals. The singer fades and the music goes on. It works on the sound while it plays, so you don’t need a file of the song, and nothing changes in Spotify."],
    ["Does it work with YouTube?", "Yes. Taking out the voice and moving the key work with any app or browser that plays sound on your Mac. The sound then comes a little after the picture."],
    ["Can I change the key of a song while it plays?", "Yes, by up to six semitones up or down. The speed stays the same."],
    ["Does it show the lyrics?", "Yes. It writes them down by listening, on your Mac, for songs in Spotify and Apple Music. They need macOS 26 or later. Some words will be wrong, and you can correct them. A song gets better each time it is played."],
    ["Does it need a microphone?", "Only for the score and to hear yourself through the speakers or headphones. Use headphones, so that the microphone hears you and not the song. It is off until you turn it on, and your voice is never saved or sent anywhere. Without one, just sing out loud."],
    ["Will the singer be gone completely?", "Often nearly, sometimes not. It depends on the song and the model. Strong echo on a voice can leave a trace."],
    ["May I use it in public?", "Your music service’s terms and the rights in each song still apply. InziteAudio doesn’t change those."],
  ],
  other: { path: "", title: "Curious about 432 Hz?", text: "The same app retunes everything you hear from 440 Hz to 432 Hz, live and song by song.", link: "432 Hz for Mac" },
};

export default async function KaraokePage({ searchParams }: { searchParams: Promise<{ country?: string | string[]; code?: string | string[] }> }) {
  const { country, code } = await searchParams;
  return <Landing pitch={pitch} query={typeof country === "string" ? country : undefined} typed={code} />;
}
