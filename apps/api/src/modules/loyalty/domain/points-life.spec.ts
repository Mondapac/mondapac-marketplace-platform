import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { endPoints, type PointsAccount } from './ledger';
import {
  endOf,
  keepPoints,
  lastDayOf,
  plannedEnd,
  quietSince,
  type PointsLife,
} from './points-life';

const at = (text: string) => Temporal.Instant.from(text);
const SYDNEY = 'Australia/Sydney';
const life = (over: Partial<PointsLife> = {}): PointsLife => ({
  timeZone: SYDNEY,
  months: 12,
  next: null,
  ...over,
});
// 10:00 on 15 March 2027 in Sydney.
const BOUGHT = at('2027-03-14T23:00:00Z');
const account = (over: Partial<PointsAccount> = {}): PointsAccount => ({
  accountId: 'account' as Id<'Account'>,
  pending: 0n,
  available: 100n,
  lastSeq: 4n,
  closedAt: null,
  activeAt: BOUGHT,
  endsAt: null,
  ended: null,
  ...over,
});
/** The start of 16 March 2028 in Sydney, which is on summer time. */
const END = at('2028-03-15T13:00:00Z');

describe('when points end', () => {
  it('is the end of the day so many months later, in the Market', () => {
    expect(endOf(BOUGHT, life())).toEqual({ endsAt: END, months: 12 });
    expect(lastDayOf(END, SYDNEY)).toBe('2028-03-15');
    // A month without that day ends on its last one.
    const { endsAt } = endOf(at('2027-01-31T00:00:00Z'), life({ months: 1, timeZone: 'UTC' }));
    expect(lastDayOf(endsAt, 'UTC')).toBe('2027-02-28');
  });

  it('follows a change of the program from the day it starts, never sooner', () => {
    const next = (months: number, from: string) => life({ next: { months, from: at(from) } });
    // It starts after the points ended.
    expect(endOf(BOUGHT, next(6, '2028-04-01T00:00:00Z')).months).toBe(12);
    // Shorter: six months are over already when it starts.
    const from = '2027-12-31T13:00:00Z';
    expect(endOf(BOUGHT, next(6, from))).toEqual({ endsAt: at(from), months: 6 });
    // Longer: the points stay.
    expect(lastDayOf(endOf(BOUGHT, next(24, from)).endsAt, SYDNEY)).toBe('2029-03-15');
  });

  it('is written when 30 days are left, not before', () => {
    expect(plannedEnd(account(), life(), at('2028-02-13T12:59:00Z'))).toBeNull();
    expect(plannedEnd(account(), life(), at('2028-02-13T13:00:00Z'))).toEqual(END);
  });

  it('leaves 30 days also when it is found late, and stays as it was written', () => {
    const now = at('2028-06-01T00:00:00Z');
    const written = plannedEnd(account(), life(), now)!;
    expect(lastDayOf(written, SYDNEY)).toBe('2028-07-01');
    const later = now.add({ hours: 200 });
    expect(plannedEnd(account({ endsAt: written }), life(), later)).toEqual(written);
  });

  it('is not written without usable points, with points on their way, or on a closed account', () => {
    const now = at('2028-06-01T00:00:00Z');
    for (const over of [
      { available: 0n },
      { available: -5n },
      { pending: 1n },
      { closedAt: now },
    ]) {
      expect(plannedEnd(account(over), life(), now)).toBeNull();
    }
  });

  it('looks at every account that needs an end, whatever the length of the months', () => {
    for (const months of [1, 2, 12]) {
      for (let day = 0; day < 400; day += 1) {
        const bought = at('2027-01-01T00:00:00Z').add({ hours: day * 24 });
        const terms = life({ months });
        // The first moment its end is written: it has to be found then.
        const now = at('2028-06-01T00:00:00Z');
        const found = Temporal.Instant.compare(bought, quietSince(terms, now)) < 0;
        if (plannedEnd(account({ activeAt: bought }), terms, now) !== null) {
          expect([months, day, found]).toEqual([months, day, true]);
        }
      }
    }
  });
});

describe('a purchase', () => {
  it('starts the months again and takes the end off; an older one changes nothing', () => {
    const ending = account({ endsAt: END });
    const now = at('2028-03-01T00:00:00Z');
    expect(keepPoints(ending, now)).toEqual({ ...ending, activeAt: now, endsAt: null });
    expect(keepPoints(ending, BOUGHT.subtract({ hours: 1 }))).toBe(ending);
    const closed = account({ closedAt: BOUGHT });
    expect(keepPoints(closed, now)).toBe(closed);
  });
});

describe('the end itself', () => {
  it('takes the usable points in one entry, and the account goes on', () => {
    const { account: after, entries } = endPoints(account({ endsAt: END }), END);
    expect(after).toEqual(
      account({ available: 0n, lastSeq: 5n, ended: { points: 100n, at: END } }),
    );
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'EXPIRY', availableDelta: -100n, sourceStep: 5n }),
    ]);
    expect(endPoints(after, END).entries).toEqual([]);
    expect(endPoints(account({ available: -3n }), END).entries).toEqual([]);
  });
});
