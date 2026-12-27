import { money, Temporal } from '@mondapac/shared-kernel';
import {
  awaitsSeller,
  DISPUTE_TEXT_MAX,
  disputeTotals,
  nextReminderAt,
  parseDisputeText,
  periodStart,
  type ClosedCaseGroup,
} from './dispute-case-work';

const NOW = Temporal.Instant.from('2026-12-27T15:00:00Z');

describe('nextReminderAt', () => {
  it('allows one reminder in 24 hours', () => {
    expect(nextReminderAt(null, NOW)).toBeNull();
    expect(nextReminderAt(NOW.subtract({ hours: 24 }), NOW)).toBeNull();
    expect(nextReminderAt(NOW.subtract({ hours: 23 }), NOW)?.toString()).toBe(
      '2026-12-27T16:00:00Z',
    );
  });
});

describe('awaitsSeller', () => {
  it('is only while the bank waits, the money is held and the seller has not answered', () => {
    const open = { bucket: 'needs-response' } as const;
    expect(awaitsSeller(open, { held: true, answered: false })).toBe(true);
    expect(awaitsSeller(open, { held: false, answered: false })).toBe(false);
    expect(awaitsSeller(open, { held: true, answered: true })).toBe(false);
    expect(awaitsSeller({ bucket: 'under-review' }, { held: true, answered: false })).toBe(false);
  });
});

describe('parseDisputeText', () => {
  it('keeps plain text, trimmed, with plain line breaks', () => {
    expect(parseDisputeText('  Left at door\r\nSigned  ')).toEqual({
      ok: true,
      text: 'Left at door\nSigned',
    });
    expect(parseDisputeText('می\u200cخواهم').ok).toBe(true);
  });

  it.each([
    [7, 'type'],
    [' \n ', 'required'],
    ['x'.repeat(DISPUTE_TEXT_MAX + 1), 'too-long'],
    ['a\u202eb', 'format'],
    ['a\u0000b', 'format'],
  ])('refuses %j', (value, code) => {
    expect(parseDisputeText(value)).toEqual({ ok: false, code });
  });

  it('counts characters, not UTF-16 units', () => {
    expect(parseDisputeText('😀'.repeat(DISPUTE_TEXT_MAX)).ok).toBe(true);
  });
});

describe('periodStart', () => {
  it("starts at midnight in the Market's zone, today included", () => {
    // 27 Dec 15:00Z is already the 28th in Brisbane (+10).
    expect(periodStart('30d', NOW, 'Australia/Brisbane')?.toString()).toBe('2026-11-28T14:00:00Z');
    expect(periodStart('90d', NOW, 'UTC')?.toString()).toBe('2026-09-29T00:00:00Z');
    expect(periodStart('12m', NOW, 'UTC')?.toString()).toBe('2025-12-27T00:00:00Z');
    expect(periodStart('all', NOW, 'UTC')).toBeNull();
  });
});

describe('disputeTotals', () => {
  const group = (fields: Partial<ClosedCaseGroup>): ClosedCaseGroup => ({
    outcome: 'lost',
    inquiry: false,
    fundsReinstated: false,
    amount: money(1000n, 'AUD'),
    count: 1,
    ...fields,
  });

  it('counts won and lost, and sums per currency what the bank kept', () => {
    expect(
      disputeTotals([
        group({ outcome: 'won', count: 2 }),
        group({ count: 1 }),
        group({ amount: money(700n, 'JPY') }),
        group({ fundsReinstated: true, amount: money(99n, 'AUD') }),
        group({ inquiry: true, amount: money(5000n, 'AUD') }),
        group({ outcome: null, amount: money(5000n, 'AUD') }),
      ]),
    ).toEqual({
      won: 2,
      lost: 3,
      winRateBps: 4000,
      amountLost: [money(1000n, 'AUD'), money(700n, 'JPY')],
    });
  });

  it('has no win rate while nothing was won or lost', () => {
    expect(disputeTotals([group({ inquiry: true })])).toEqual({
      won: 0,
      lost: 0,
      winRateBps: null,
      amountLost: [],
    });
  });
});
