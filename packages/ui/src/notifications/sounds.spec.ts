import { describe, expect, it } from 'vitest';
import { RING_TONES, soundSamples, soundSeconds, type ChimeSound } from './sounds.ts';

const RATE = 16_000;
const ALL: readonly ChimeSound[] = [...RING_TONES, 'reminder', 'stopped'];
const loudest = (samples: Float32Array) =>
  samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);

/** The mean level of the loudest 400 ms, in decibels: what the ear takes as loudness. */
function level(samples: Float32Array): number {
  const span = Math.floor(RATE * 0.4);
  let best = 0;
  for (let start = 0; start + span <= samples.length; start += span / 8) {
    let sum = 0;
    for (let i = start; i < start + span; i += 1) sum += samples[i]! ** 2;
    best = Math.max(best, sum / span);
  }
  return 10 * Math.log10(best);
}

/** The panels' first order sound: two sine notes that peak at 0.18 and fade within 0.32 s. */
function firstSound(): Float32Array {
  const samples = new Float32Array(RATE);
  for (const [hz, at] of [
    [1318.5, 0],
    [1760, 0.14],
  ] as const) {
    for (let i = 0; i < 0.32 * RATE; i += 1) {
      const t = i / RATE;
      const gain =
        t < 0.02 ? 1e-4 * 1800 ** (t / 0.02) : 0.18 * (1e-4 / 0.18) ** ((t - 0.02) / 0.3);
      samples[Math.round(at * RATE) + i]! += gain * Math.sin(2 * Math.PI * hz * t);
    }
  }
  return samples;
}

/** How strongly a stretch of the sound holds one frequency. */
function strength(samples: Float32Array, hz: number, from: number, seconds: number): number {
  let re = 0;
  let im = 0;
  for (let i = Math.round(from * RATE); i < (from + seconds) * RATE; i += 1) {
    re += samples[i]! * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += samples[i]! * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return Math.hypot(re, im);
}

describe('the ringing sounds', () => {
  it.each(ALL)('%s peaks just under the full scale, never over it', (sound) => {
    const samples = soundSamples(sound, RATE);
    expect(loudest(samples)).toBeCloseTo(0.89, 2);
    expect(samples.every(Number.isFinite)).toBe(true);
    // It starts and ends in silence, so it does not click.
    expect(Math.abs(samples[0]!)).toBeLessThan(0.02);
    expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.05);
  });

  it.each([...RING_TONES, 'reminder'] as const)(
    '%s is at least 12 dB louder and much longer than the first sound',
    (sound) => {
      expect(level(soundSamples(sound, RATE)) - level(firstSound())).toBeGreaterThan(12);
      expect(soundSeconds(sound)).toBeGreaterThan(1.9);
      expect(soundSeconds(sound)).toBeLessThan(3.2);
    },
  );

  it('rises for an order and falls for the reminder, so the two are told apart', () => {
    const [low, high] = [523.25, 783.99];
    const rising = soundSamples('rising', RATE);
    expect(strength(rising, low, 0, 0.15)).toBeGreaterThan(5 * strength(rising, high, 0, 0.15));
    expect(strength(rising, high, 0.4, 0.15)).toBeGreaterThan(5 * strength(rising, low, 0.4, 0.15));
    const reminder = soundSamples('reminder', RATE);
    expect(strength(reminder, high, 0, 0.15)).toBeGreaterThan(5 * strength(reminder, low, 0, 0.15));
  });

  it('is short when it only says that ringing has stopped', () => {
    expect(soundSeconds('stopped')).toBeLessThan(0.7);
  });
});
