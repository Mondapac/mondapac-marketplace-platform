// The panels' ringing sounds (panel sound design v3, section 3), computed as samples in the
// browser: no audio file, so nothing to license, load or allow in the page's CSP. The recipe is the
// one of the samples the owner listened to: warm notes with overtones, gently saturated, close to
// the full scale. The old sound was two soft sine notes at 18 % of the scale.

/** The sounds a new order (or an urgent admin alert) may ring with; `rising` is the default. */
export const RING_TONES = ['rising', 'bell', 'phone'] as const;
export type RingTone = (typeof RING_TONES)[number];

/**
 * Every sound: the three ring tones; `reminder`, falling notes for an order still waiting for its
 * seller's answer close to its deadline, so the seller hears at once which one it is; and
 * `stopped`, two short falling notes when the panel can ring no more (signed out).
 */
export type ChimeSound = RingTone | 'reminder' | 'stopped';

/** One overtone: its multiple of the note, its strength, and how fast it fades (0 = it does not). */
type Overtone = readonly [multiple: number, strength: number, decay: number];

interface Note {
  readonly hz: number;
  readonly at: number;
  readonly seconds: number;
  readonly overtones: readonly Overtone[];
  readonly attack: number;
  readonly release: number;
}

const WARM: readonly Overtone[] = [
  [1, 1, 2.2],
  [2, 0.7, 2.8],
  [3, 0.55, 3.5],
  [4, 0.3, 4.5],
  [5, 0.2, 6],
];
const BELL: readonly Overtone[] = [
  [1, 0.9, 2],
  [2, 0.8, 2.4],
  [2.76, 0.6, 3.4],
  [4.07, 0.35, 5],
  [5.4, 0.25, 7],
];
const BUZZER: readonly Overtone[] = [1, 3, 5, 7, 9].map((k) => [k, 1 / k, 0] as const);

/** Overtones above this are left out: they add harshness, not loudness, and may alias. */
const HIGHEST_HZ = 9_000;
/** The peak of every sound, just under the full scale. */
const PEAK = 0.89;
/** How hard the mix is pushed into the soft limiter: louder to the ear at the same peak. */
const DRIVE = 1.6;

/** A run of notes, played `times` times. */
function run(hz: readonly number[], step: number, every: number, times: number): readonly Note[] {
  return Array.from({ length: times }, (_, turn) =>
    hz.map((note, i) => ({
      hz: note,
      at: turn * every + i * step,
      seconds: i < hz.length - 1 ? 0.2 : 0.34,
      overtones: WARM,
      attack: 0.006,
      release: 0.05,
    })),
  ).flat();
}

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;

const NOTES: Readonly<Record<ChimeSound, readonly Note[]>> = {
  rising: run([C5, E5, G5], 0.17, 0.75, 3),
  reminder: run([G5, E5, C5], 0.2, 0.8, 3),
  stopped: run([G5, C5], 0.22, 0, 1),
  bell: [
    [0, 784],
    [0.42, 622],
    [0.84, 784],
    [1.5, 784],
  ].map(([at, hz]) => ({
    hz: hz!,
    at: at!,
    seconds: 1.3,
    overtones: BELL,
    attack: 0.003,
    release: 0.2,
  })),
  phone: Array.from({ length: 32 }, (_, i) => ({
    hz: i % 2 === 0 ? C5 : E5,
    at: Math.floor(i / 16) * 1.5 + (i % 16) * 0.0625,
    seconds: 0.066,
    overtones: BUZZER,
    attack: 0.003,
    release: 0.004,
  })),
};

/** How long a sound lasts, in seconds. */
export function soundSeconds(sound: ChimeSound): number {
  return Math.max(...NOTES[sound].map((note) => note.at + note.seconds));
}

/** The samples of a sound at full volume, one channel, between -0.89 and 0.89. */
export function soundSamples(sound: ChimeSound, sampleRate: number): Float32Array<ArrayBuffer> {
  const mix = new Float32Array(Math.ceil(soundSeconds(sound) * sampleRate));
  for (const note of NOTES[sound]) {
    const start = Math.round(note.at * sampleRate);
    const length = Math.min(Math.floor(note.seconds * sampleRate), mix.length - start);
    for (const [multiple, strength, decay] of note.overtones) {
      const hz = note.hz * multiple;
      if (hz >= Math.min(HIGHEST_HZ, sampleRate / 2)) continue;
      const turn = (2 * Math.PI * hz) / sampleRate;
      for (let i = 0; i < length; i += 1) {
        const t = i / sampleRate;
        const envelope =
          Math.min(1, t / note.attack) * Math.min(1, (note.seconds - t) / note.release);
        mix[start + i]! += strength * envelope * Math.exp(-decay * t) * Math.sin(turn * i);
      }
    }
  }
  const loudest = mix.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const scale = PEAK / Math.tanh(DRIVE);
  return mix.map((x) => scale * Math.tanh((DRIVE * x) / loudest));
}
