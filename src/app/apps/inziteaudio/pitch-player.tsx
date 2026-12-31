"use client";

import { useEffect, useRef, useState } from "react";

const CHORD = [-12, 0, 3, 7, 12]; // A minor, in semitones from A
type Pitch = 440 | 432;

/** The same chord at both pitches, made in the browser when asked. */
export function PitchPlayer() {
  const [pitch, setPitch] = useState<Pitch>(440);
  const [isPlaying, setPlaying] = useState(false);
  const audio = useRef<{ context: AudioContext; out: GainNode; tones: { osc: OscillatorNode; note: number }[] } | null>(null);

  useEffect(() => () => void audio.current?.context.close(), []);

  function start() {
    const context = new AudioContext(), out = context.createGain(), soft = context.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 1400;
    out.gain.value = 0;
    soft.connect(out).connect(context.destination);
    const tones = CHORD.map((note) => {
      const osc = context.createOscillator(), level = context.createGain();
      osc.type = "triangle";
      osc.frequency.value = pitch * 2 ** (note / 12);
      level.gain.value = 0.12;
      osc.connect(level).connect(soft);
      osc.start();
      return { osc, note };
    });
    out.gain.linearRampToValueAtTime(0.6, context.currentTime + 0.4);
    audio.current = { context, out, tones };
    setPlaying(true);
  }

  function stop() {
    const playing = audio.current;
    audio.current = null;
    setPlaying(false);
    if (!playing) return;
    playing.out.gain.cancelScheduledValues(playing.context.currentTime);
    playing.out.gain.setTargetAtTime(0, playing.context.currentTime, 0.08);
    setTimeout(() => void playing.context.close(), 600);
  }

  function choose(next: Pitch) {
    setPitch(next);
    const playing = audio.current;
    playing?.tones.forEach(({ osc, note }) => osc.frequency.setTargetAtTime(next * 2 ** (note / 12), playing.context.currentTime, 0.03));
  }

  const place = pitch === 440 ? "translate-x-0 bg-[#e8766f]" : "translate-x-full bg-accent";
  return (
    <div className="flex flex-wrap items-center gap-5">
      <button
        onClick={isPlaying ? stop : start}
        aria-label={isPlaying ? "Stop the chord" : "Play the chord"}
        className="grid h-16 w-16 place-items-center rounded-full bg-(--ia-text) text-(--ia-page) transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none"
      >
        <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
          {isPlaying ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
        </svg>
      </button>
      <div role="radiogroup" aria-label="Pitch of the note A" className="relative grid w-64 grid-cols-2 rounded-full bg-(--ia-field) p-1.5">
        <span aria-hidden className={`absolute inset-y-1.5 left-1.5 w-[calc(50%-0.375rem)] rounded-full transition-[translate,background-color] duration-300 motion-reduce:transition-none ${place}`} />
        {([440, 432] as const).map((hz) => (
          <button
            key={hz}
            role="radio"
            aria-checked={pitch === hz}
            onClick={() => choose(hz)}
            className={`relative rounded-full py-3 text-lg font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-(--ia-text) ${pitch === hz ? "text-[#06181e]" : "text-(--ia-soft)"}`}
          >
            {hz} Hz
          </button>
        ))}
      </div>
    </div>
  );
}
