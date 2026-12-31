import { timeProblem } from './linear-time.fixture';

/** Reads each character once, with enough work on each to be measured. */
function readOnce(text: string): number {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) {
    for (let turn = 0; turn < 100; turn += 1) sum = (sum * 31 + text.charCodeAt(index)) % 65_521;
  }
  return sum;
}

describe('timeProblem', () => {
  it('finds none in a pattern that reads a text once', () => {
    expect(timeProblem(readOnce, { word: 'ab', length: 20_000, limitMillis: 1500 })).toBeNull();
  });

  it('refuses a pattern that backtracks, also far below the limit', () => {
    const read = (text: string): boolean => /a+b/u.test(text);
    expect(timeProblem(read, { word: 'a', length: 10_000, limitMillis: 60_000 })).toContain(
      'a quarter of it',
    );
  });

  it('refuses a reading over the limit, also when it grows evenly', () => {
    expect(timeProblem(readOnce, { word: 'ab', length: 20_000, limitMillis: 0.001 })).toContain(
      'limit 0.001',
    );
  });

  it('does not count the time the thread waits for the machine', () => {
    const cell = new Int32Array(new SharedArrayBuffer(4));
    const length = 100_000;
    const read = (text: string): number => {
      if (text.length === length) Atomics.wait(cell, 0, 0, 1000);
      return readOnce(text);
    };
    expect(timeProblem(read, { word: 'ab', length, limitMillis: 900 })).toBeNull();
  });
});
