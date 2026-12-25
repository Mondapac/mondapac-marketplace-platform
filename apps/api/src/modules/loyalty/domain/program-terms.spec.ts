import { MAX_RATE, MAX_RATE_ROWS, parseRateRows, rateFor } from './program-terms';

const row = (fromMinor: number, on = true, base = 100, plans = { silver: 150, gold: 200 }) => ({
  fromMinor,
  on,
  base,
  plans,
});

describe('the rates of the points program', () => {
  it('reads the rows of a version', () => {
    expect(parseRateRows({ rows: [row(0), row(15000, false)] })).toEqual([
      {
        fromMinor: 0n,
        on: true,
        base: 100,
        plans: new Map([
          ['silver', 150],
          ['gold', 200],
        ]),
      },
      {
        fromMinor: 15000n,
        on: false,
        base: 100,
        plans: new Map([
          ['silver', 150],
          ['gold', 200],
        ]),
      },
    ]);
  });

  it.each([
    ['nothing', null],
    ['no rows', { rows: [] }],
    ['too many rows', { rows: Array.from({ length: MAX_RATE_ROWS + 1 }, (_, n) => row(n)) }],
    ['a first row above zero', { rows: [row(1)] }],
    ['a first row that is off', { rows: [row(0, false)] }],
    ['rows that do not rise', { rows: [row(0), row(500), row(500)] }],
    ['a rate above the limit', { rows: [row(0, true, MAX_RATE + 1)] }],
    ['a rate below zero', { rows: [row(0, true, -1)] }],
    ['a rate that is not whole', { rows: [row(0, true, 1.5)] }],
    ['a plan rate that is no number', { rows: [{ ...row(0), plans: { gold: '2' } }] }],
    ['an amount that is no number', { rows: [{ ...row(0), fromMinor: '0' }] }],
    ['a row that is no object', { rows: [7] }],
  ])('refuses %s', (_name, rates) => {
    expect(parseRateRows(rates)).toBeNull();
  });

  it('takes the last range that is on, then the plan, else the base rate', () => {
    const second = row(15000, true, 125, { silver: 175, gold: 225 });
    const on = { rows: parseRateRows({ rows: [row(0), second] })! };
    const off = { rows: parseRateRows({ rows: [row(0), { ...second, on: false }] })! };
    expect(rateFor(on, 14999n, 'gold')).toBe(200);
    expect(rateFor(on, 15000n, 'gold')).toBe(225);
    expect(rateFor(on, 15000n, 'silver')).toBe(175);
    expect(rateFor(on, 15000n, 'a-new-plan')).toBe(125);
    expect(rateFor(on, 15000n, null)).toBe(125);
    expect(rateFor(off, 15000n, 'gold')).toBe(200);
  });
});
