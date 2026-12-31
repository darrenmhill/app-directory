"use client";

import { useEffect, useRef, useState } from "react";

const FOLDER = "/apps/inziteaudio/demo/";
type Levels = Record<string, number>;

/** Plays files in step with each other, each at its own level, over and over. They load when asked for. */
function usePlayer(names: string[], levels: Levels) {
  const [state, setState] = useState<"off" | "loading" | "playing" | "failed">("off");
  const now = useRef<{ context: AudioContext; gains: Record<string, GainNode> } | null>(null);
  const isWanted = useRef(false), wanted = useRef(levels);

  useEffect(() => {
    wanted.current = levels;
    const playing = now.current;
    if (playing) for (const name of names) playing.gains[name]?.gain.setTargetAtTime(levels[name], playing.context.currentTime, 0.03);
  }, [levels, names]);
  useEffect(() => () => {
    isWanted.current = false;
    void now.current?.context.close();
  }, []);

  async function toggle() {
    if (state === "loading") return;
    if (now.current) {
      const { context } = now.current;
      if (context.state === "running") {
        await context.suspend();
        setState("off");
      } else {
        await context.resume();
        setState("playing");
      }
      return;
    }
    // Made at once, as browsers only allow sound right after a click.
    const context = new AudioContext();
    isWanted.current = true;
    setState("loading");
    try {
      const sounds = await Promise.all(names.map(async (name) => {
        const answer = await fetch(`${FOLDER}${name}.m4a`);
        if (!answer.ok) throw new Error(name);
        return context.decodeAudioData(await answer.arrayBuffer());
      }));
      if (!isWanted.current) return void context.close();
      const gains: Record<string, GainNode> = {}, start = context.currentTime + 0.05;
      sounds.forEach((buffer, i) => {
        const source = context.createBufferSource(), gain = context.createGain();
        gain.gain.value = wanted.current[names[i]];
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain).connect(context.destination);
        source.start(start);
        gains[names[i]] = gain;
      });
      now.current = { context, gains };
      await context.resume();
      setState("playing");
    } catch {
      void context.close();
      setState("failed");
    }
  }
  return { state, toggle };
}

function PlayButton({ state, toggle }: ReturnType<typeof usePlayer>) {
  const isPlaying = state === "playing";
  return (
    <button
      onClick={toggle}
      aria-label={isPlaying ? "Pause the song" : "Play the song"}
      aria-busy={state === "loading"}
      className={`grid h-16 w-16 shrink-0 place-items-center rounded-full bg-(--ia-text) text-(--ia-page) transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none ${state === "loading" ? "animate-pulse motion-reduce:animate-none" : ""}`}
    >
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
        {isPlaying ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
      </svg>
    </button>
  );
}

const Failed = () => <p role="alert" className="text-sm text-(--ia-error)">The song couldn’t be loaded. Check your connection and press play again.</p>;

function Choice<T extends string>({ label, options, value, choose, color }: { label: string; options: readonly (readonly [T, string])[]; value: T | null; choose: (v: T) => void; color: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full flex-wrap gap-1 rounded-3xl bg-(--ia-field) p-1.5">
      {options.map(([id, title]) => (
        <button
          key={id}
          aria-pressed={value === id}
          onClick={() => choose(id)}
          className={`rounded-full px-5 py-2.5 font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-(--ia-text) motion-reduce:transition-none ${value === id ? `${color(id)} text-[#06181e]` : "text-(--ia-soft) hover:text-(--ia-text)"}`}
        >
          {title}
        </button>
      ))}
    </div>
  );
}

const TUNINGS = ["song-440", "song-432"];

/** The same song before and after InziteAudio, in step. */
export function TuningDemo() {
  const [pitch, setPitch] = useState<"song-440" | "song-432">("song-440");
  const [levels, setLevels] = useState<Levels>({ "song-440": 1, "song-432": 0 });
  const player = usePlayer(TUNINGS, levels);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-5">
        <PlayButton {...player} />
        <Choice
          label="Tuning"
          options={[["song-440", "440 Hz"], ["song-432", "432 Hz"]] as const}
          value={pitch}
          choose={(p) => {
            setPitch(p);
            setLevels({ "song-440": p === "song-440" ? 1 : 0, "song-432": p === "song-432" ? 1 : 0 });
          }}
          color={(p) => (p === "song-440" ? "bg-[#e8766f]" : "bg-accent")}
        />
      </div>
      {player.state === "failed" && <Failed />}
    </div>
  );
}

const PARTS = ["voice", "music"];
const MIXES = { song: { voice: 1, music: 1 }, karaoke: { voice: 0, music: 1 }, voice: { voice: 1, music: 0 } } as const;

/** The song as InziteAudio took it apart. */
export function KaraokeDemo() {
  const [levels, setLevels] = useState<Levels>(MIXES.song);
  const player = usePlayer(PARTS, levels);
  const mix = (Object.keys(MIXES) as (keyof typeof MIXES)[]).find((m) => PARTS.every((p) => MIXES[m][p as "voice"] === levels[p])) ?? null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-5">
        <PlayButton {...player} />
        <Choice
          label="What you hear"
          options={[["song", "Song"], ["karaoke", "Karaoke"], ["voice", "Voice only"]] as const}
          value={mix}
          choose={(m) => setLevels(MIXES[m])}
          color={(m) => (m === "song" ? "bg-[#e8766f]" : "bg-accent")}
        />
      </div>
      <div className="grid max-w-md gap-4">
        {([["voice", "Lead singer"], ["music", "Everything else"]] as const).map(([part, title]) => (
          <label key={part} className="grid grid-cols-[8.5rem_1fr_3rem] items-center gap-3 text-sm font-medium">
            {title}
            <input type="range" min={0} max={100} value={Math.round(levels[part] * 100)} onChange={(e) => setLevels({ ...levels, [part]: Number(e.target.value) / 100 })} className="w-full accent-accent" />
            <span className="text-right tabular-nums text-(--ia-faint)">{Math.round(levels[part] * 100)}%</span>
          </label>
        ))}
      </div>
      {player.state === "failed" && <Failed />}
    </div>
  );
}
