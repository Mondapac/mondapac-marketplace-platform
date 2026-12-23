import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { BriefMemory } from './brief-memory';

describe('BriefMemory', () => {
  let clock: FixedClock;
  let memory: BriefMemory<number>;
  let loads: number;
  const load =
    (keep = true) =>
    () =>
      Promise.resolve({ value: ++loads, keep });

  beforeEach(() => {
    clock = new FixedClock(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    memory = new BriefMemory(clock, 1000, 2);
    loads = 0;
  });
  const pass = (ms: number) => clock.advance(Temporal.Duration.from({ milliseconds: ms }));

  it('reuses an answer until its time is over', async () => {
    expect(await memory.read('a', load())).toBe(1);
    pass(999);
    expect(await memory.read('a', load())).toBe(1);
    pass(1);
    expect(await memory.read('a', load())).toBe(2);
  });

  it('shares one load between calls at the same moment', async () => {
    expect(await Promise.all([memory.read('a', load()), memory.read('a', load())])).toEqual([1, 1]);
  });

  it('keeps neither a failed load nor an answer that says so', async () => {
    await expect(memory.read('a', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await memory.read('a', load(false))).toBe(1);
    expect(await memory.read('a', load())).toBe(2);
  });

  it('drops the oldest answer when it is full', async () => {
    for (const key of ['a', 'b', 'c']) await memory.read(key, load());
    expect(await memory.read('b', load())).toBe(2);
    expect(await memory.read('a', load())).toBe(4);
  });
});
