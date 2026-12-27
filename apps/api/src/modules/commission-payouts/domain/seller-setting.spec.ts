import { type Id, Temporal } from '@mondapac/shared-kernel';
import type { DatedValue } from './market-commission';
import { judgeSellerChange, wouldNeedMore, type SellerSettingVersion } from './seller-setting';

const NOW = Temporal.Instant.from('2027-01-10T00:00:00Z');
const START = NOW.add({ hours: 24 * 4 });
const MANUAL = 1;
const AUTOMATIC = 0;

/** A Market's value from always, and the changes after it. */
const course = (
  value: number,
  ...changes: readonly (readonly [Temporal.Instant, number])[]
): readonly DatedValue<number>[] => [
  { startsAt: null, value },
  ...changes.map(([startsAt, next]) => ({ startsAt, value: next })),
];
const waiting = (number: number | null, noticeHours: number): SellerSettingVersion => ({
  id: '01990000-0000-7000-8000-000000000001' as Id<'SellerSettingVersion'>,
  sellerId: '01990000-0000-7000-8000-000000000002' as Id<'Seller'>,
  setting: 'payout-approval',
  ...{ number, noticeHours, startsAt: START, supersedesId: null, createdAt: NOW },
  ...{ scheduledBy: null, reason: null, cancelled: null },
});

describe('a waiting change of one seller beside a change of the general value', () => {
  it('stands in the way when it would have needed a longer wait', () => {
    // Automatic as everybody else changed nothing, so it waited for nothing; under an approval it is better.
    const manual = course(AUTOMATIC, [NOW.add({ minutes: 2 }), MANUAL]);
    expect(wouldNeedMore(waiting(AUTOMATIC, 0), null, course(AUTOMATIC), NOW)).toBe(false);
    expect(wouldNeedMore(waiting(AUTOMATIC, 0), null, manual, NOW)).toBe(true);
  });

  it('does not when it already had the longest wait it can need', () => {
    // The general value goes the same way at the same moment: the seller's change had its 72 hours.
    const same = course(MANUAL, [START, AUTOMATIC]);
    expect(wouldNeedMore(waiting(AUTOMATIC, 72), null, same, NOW)).toBe(false);
    expect(wouldNeedMore(waiting(AUTOMATIC, 0), null, same, NOW)).toBe(true);
    // One that is decided now depends on a change that can still be cancelled.
    const numbers = { before: null, after: AUTOMATIC };
    expect(judgeSellerChange('payout-approval', numbers, START, same, NOW)).toBeNull();
  });
});
