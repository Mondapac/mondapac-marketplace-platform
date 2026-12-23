// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChime } from './chime.ts';
import { soundSeconds } from './sounds.ts';

const RATE = 8_000;

/** A Web Audio API that only notes what it is asked to play. */
function fakeAudio(state = 'running') {
  const played: { seconds: number; volume: number; stopped: boolean }[] = [];
  class FakeContext {
    state = state;
    sampleRate = RATE;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createBuffer(_channels: number, length: number) {
      return { length, copyToChannel: vi.fn() };
    }
    createGain() {
      return { gain: { value: 1, setTargetAtTime: () => {} }, connect: (next: unknown) => next };
    }
    createBufferSource() {
      const one = { seconds: 0, volume: 1, stopped: false };
      const source = {
        buffer: null as { length: number } | null,
        connect: (next: { gain: { value: number } }) => {
          one.volume = next.gain.value;
          return next;
        },
        start: () => {
          one.seconds = source.buffer!.length / RATE;
          played.push(one);
        },
        stop: () => {
          one.stopped = true;
        },
        onended: null as (() => void) | null,
      };
      return source;
    }
  }
  vi.stubGlobal('AudioContext', FakeContext);
  return played;
}

afterEach(() => vi.unstubAllGlobals());

describe('chime', () => {
  it('plays the sound asked for, at full volume unless told otherwise', async () => {
    const played = fakeAudio();
    const chime = createChime();
    expect(await chime.play('rising')).toBe(true);
    expect(await chime.play('phone', 0.25)).toBe(true);
    expect(played.map((one) => one.volume)).toEqual([1, 0.25]);
    expect(played[0]!.seconds).toBeCloseTo(soundSeconds('rising'), 2);
    expect(played[1]!.seconds).toBeCloseTo(soundSeconds('phone'), 2);
  });

  it('replaces a sound that is still playing instead of playing over it', async () => {
    const played = fakeAudio();
    const chime = createChime();
    await chime.play('bell');
    await chime.play('bell');
    expect(played.map((one) => one.stopped)).toEqual([true, false]);
  });

  it('never goes over the full scale', async () => {
    const played = fakeAudio();
    await createChime().play('rising', 4);
    expect(played[0]!.volume).toBe(1);
  });

  it('says so where the browser blocks sound, or has none', async () => {
    const played = fakeAudio('suspended');
    expect(await createChime().play('rising')).toBe(false);
    expect(played).toEqual([]);
    vi.unstubAllGlobals();
    expect(await createChime().play('rising')).toBe(false);
  });
});
