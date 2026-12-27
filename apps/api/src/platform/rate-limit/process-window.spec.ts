import { processWindow } from './process-window';

describe('processWindow', () => {
  it('allows the limit per key per window, then refuses until the next window', () => {
    let now = 0;
    const limiter = processWindow(2, 1000, { now: () => now });
    expect([limiter.take('a'), limiter.take('a'), limiter.take('a'), limiter.take('b')]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    now = 1000;
    expect(limiter.take('a')).toBe(true);
  });

  it('puts new keys in one shared bucket once the table is full, without locking out known keys', () => {
    const limiter = processWindow(2, 1000, { maxKeys: 2, now: () => 0 });
    expect([limiter.take('a'), limiter.take('b')]).toEqual([true, true]);
    // c and d share the overflow bucket of 2.
    expect([limiter.take('c'), limiter.take('d'), limiter.take('e')]).toEqual([true, true, false]);
    expect(limiter.take('a')).toBe(true);
  });

  it('caps all keys together per window and reports it', () => {
    let now = 0;
    const onTotalSpent = jest.fn();
    const limiter = processWindow(5, 1000, { total: 3, now: () => now, onTotalSpent });
    expect(['a', 'b', 'c', 'd', 'e'].map((key) => limiter.take(key))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(onTotalSpent).toHaveBeenCalledTimes(1);
    now = 1000;
    expect(limiter.take('d')).toBe(true);
  });
});
