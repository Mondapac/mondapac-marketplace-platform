// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChime } from './chime.ts';

// The two sounds, read off the oscillators a fake Web Audio API is asked to start.

function fakeAudio() {
  const frequencies: { hz: number; at: number }[] = [];
  class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createGain() {
      const param = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
      return { gain: param, connect: (next: unknown) => next };
    }
    createOscillator() {
      const osc = {
        type: '',
        frequency: { value: 0 },
        connect: (next: unknown) => next,
        start: (at: number) => frequencies.push({ hz: osc.frequency.value, at }),
        stop: vi.fn(),
      };
      return osc;
    }
  }
  vi.stubGlobal('AudioContext', FakeContext);
  return frequencies;
}

afterEach(() => vi.unstubAllGlobals());

describe('chime sounds', () => {
  it('plays two rising notes by default, and for the order sound', async () => {
    const played = fakeAudio();
    const chime = createChime();
    expect(await chime.play()).toBe(true);
    expect(await chime.play('order')).toBe(true);
    expect(played.map((n) => n.hz)).toEqual([1318.5, 1760, 1318.5, 1760]);
  });

  it('plays three falling notes for the reminder, a different sound from the order one', async () => {
    const played = fakeAudio();
    expect(await createChime().play('reminder')).toBe(true);
    expect(played.map((n) => n.hz)).toEqual([1568, 1318.5, 1046.5]);
    const starts = played.map((n) => n.at);
    expect(starts[1]! - starts[0]!).toBeCloseTo(0.12);
    expect(starts[2]! - starts[1]!).toBeCloseTo(0.12);
  });

  it('plays nothing where the browser has no audio', async () => {
    expect(await createChime().play('reminder')).toBe(false);
  });
});
