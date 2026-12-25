import { Temporal } from '@mondapac/shared-kernel';
import { apologyNoteOf, localMonthOf, overLimitOf } from './apology';

const limits = { perOrderMinor: 2000n, monthlyPerStaffMinor: 20_000n };

describe('the limits of an apology', () => {
  it.each([
    [2000n, 0n, 0n, null],
    [2001n, 0n, 0n, 'ORDER'],
    [1500n, 501n, 0n, 'ORDER'],
    [1500n, 500n, 18_500n, null],
    [1500n, 500n, 18_501n, 'MONTH'],
    // Above both, the order is named: it is the one nobody else's month can change.
    [2500n, 0n, 20_000n, 'ORDER'],
  ] as const)('%s with %s on the order and %s in the month: %s', (amount, order, month, limit) => {
    expect(overLimitOf({ amount, usedOnOrder: order, usedInMonth: month, limits })).toBe(limit);
  });

  it("counts in the calendar month of the Market's zone, not of UTC", () => {
    const at = Temporal.Instant.from('2026-10-31T14:30:00Z');
    expect(localMonthOf(at, 'Australia/Brisbane')).toBe('2026-11');
    expect(localMonthOf(at, 'Europe/London')).toBe('2026-10');
  });
});

describe('the note of an apology', () => {
  it.each([
    [undefined, { ok: true, note: null }],
    ['  \n ', { ok: true, note: null }],
    [' Box was open\r\nand wet ', { ok: true, note: 'Box was open\nand wet' }],
    ['😀'.repeat(500), { ok: true, note: '😀'.repeat(500) }],
    ['x'.repeat(501), { ok: false, code: 'length' }],
    ['a\u202Eb', { ok: false, code: 'format' }],
    ['a\tb', { ok: false, code: 'format' }],
    [5, { ok: false, code: 'type' }],
  ])('reads %j', (value, expected) => {
    expect(apologyNoteOf(value)).toEqual(expected);
  });
});
