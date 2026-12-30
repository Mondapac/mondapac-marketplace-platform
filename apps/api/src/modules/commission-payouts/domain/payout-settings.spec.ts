import { Temporal } from '@mondapac/shared-kernel';
import type { DatedValue } from './market-commission';
import {
  DatedPayoutTerms,
  effectiveSteps,
  payoutDirection,
  type DatedPayoutNumbers,
} from './payout-settings';
import { sellerChangeDirection } from './seller-setting';

// The payout terms as dated numbers (ADR-0077): which value holds when, and which way a change goes for a
// seller, also when it means going back to a value of the Market that is about to change.

const at = (iso: string) => Temporal.Instant.from(iso);
const [JAN, FEB, MAR, APR] = [
  at('2027-01-01T00:00:00Z'),
  at('2027-02-01T00:00:00Z'),
  at('2027-03-01T00:00:00Z'),
  at('2027-04-01T00:00:00Z'),
];
const always = <T>(value: T): readonly DatedValue<T>[] => [{ startsAt: null, value }];
const GENERAL: DatedPayoutNumbers<number> = {
  'payout-days': always(0b10),
  'payout-time': always(600),
  'payout-minimum': always(5000),
  'payout-hold-carrier': always(7),
  'payout-hold-seller-click': always(14),
  'payout-approval': always(0),
};
const NONE: DatedPayoutNumbers<number | null> = {
  ...{ 'payout-days': [], 'payout-time': [], 'payout-minimum': [] },
  ...{ 'payout-hold-carrier': [], 'payout-hold-seller-click': [], 'payout-approval': [] },
};
const terms = (
  own: Partial<DatedPayoutNumbers<number | null>> = {},
  general: Partial<DatedPayoutNumbers<number>> = {},
) =>
  new DatedPayoutTerms(
    { ...GENERAL, ...general },
    { ...NONE, ...own },
    { minimumCap: 100_000, firstPayoutManual: true },
  );

describe('the payout terms of a seller at an instant', () => {
  it('are those of the Market without values of its own', () => {
    expect(terms().at(FEB)).toEqual({
      ...{ weekdays: ['TUE'], localTime: '10:00', holdDaysCarrier: 7, holdDaysSellerClick: 14 },
      ...{ minimumMinor: 5000n, approvalMode: 'AUTO', firstPayoutManual: true },
    });
  });

  it("are the seller's own from their start until they end", () => {
    const own = {
      'payout-hold-carrier': [
        { startsAt: null, value: null },
        { startsAt: FEB, value: 20 },
        { startsAt: MAR, value: null },
      ],
    };
    const days = (when: Temporal.Instant) => terms(own).at(when)?.holdDaysCarrier;
    expect([days(JAN), days(FEB), days(MAR)]).toEqual([7, 20, 7]);
    expect(terms(own).ownNumber('payout-hold-carrier', MAR)).toBeNull();
  });

  it.each([
    ['a hold under 7 days', { 'payout-hold-carrier': always(6) }],
    ['a minimum above the cap of the Market', { 'payout-minimum': always(100_001) }],
    ['no payout day', { 'payout-days': always(0) }],
    ['a setting without its first version', { 'payout-time': [{ startsAt: MAR, value: 700 }] }],
  ])('are unusable as a whole with %s', (_label, own) => {
    expect(terms(own).at(FEB)).toBeNull();
  });

  it('keep the hold days and the schedule when only the minimum is above a lowered cap', () => {
    const above = terms({ 'payout-minimum': always(100_001) });
    expect(above.holdDaysAt(FEB)).toEqual({ holdDaysCarrier: 7, holdDaysSellerClick: 14 });
    expect(above.scheduleAt(FEB)).toEqual({ weekdays: ['TUE'], localTime: '10:00' });
    expect(above.approvalModeAt(FEB)).toBe('AUTO');
    expect(terms({ 'payout-hold-carrier': always(6) }).holdDaysAt(FEB)).toBeNull();
    expect(terms({ 'payout-days': always(0) }).scheduleAt(FEB)).toBeNull();
    expect(terms({ 'payout-approval': always(2) }).approvalModeAt(FEB)).toBeNull();
  });

  it('know when another day or time starts next, of the Market or the seller', () => {
    const both = terms(
      { 'payout-time': [...always(null), { startsAt: APR, value: 700 }] },
      { 'payout-days': [...always(0b10), { startsAt: MAR, value: 0b110 }] },
    );
    expect(both.nextScheduleStart(FEB)).toEqual(MAR);
    expect(both.nextScheduleStart(MAR)).toEqual(APR);
    expect(both.nextScheduleStart(APR)).toBeNull();
    const hold = terms({
      'payout-hold-carrier': [...always(null), { startsAt: APR, value: 20 }],
    });
    expect(hold.nextScheduleStart(FEB)).toBeNull();
  });
});

it.each([
  ['payout-hold-carrier', 7, 8, 'worse'],
  ['payout-hold-carrier', 8, 7, 'better'],
  ['payout-hold-seller-click', 14, 15, 'worse'],
  ['payout-minimum', 5000, 5001, 'worse'],
  ['payout-minimum', 5000, 4999, 'neutral'],
  ['payout-days', 0b10, 0b110, 'neutral'],
  ['payout-days', 0b110, 0b10, 'worse'],
  ['payout-days', 0b10, 0b100, 'worse'],
  ['payout-time', 600, 700, 'neutral'],
  ['payout-approval', 0, 1, 'neutral'],
  ['payout-approval', 1, 0, 'better'],
  ['payout-approval', 1, 1, 'same'],
] as const)('a change of %s from %i to %i is %s for a seller', (setting, from, to, direction) => {
  expect(payoutDirection(setting, from, to)).toBe(direction);
});

describe('a change for one seller beside a planned change of the Market', () => {
  const general: readonly DatedValue<number>[] = [
    { startsAt: null, value: 7 },
    { startsAt: MAR, value: 21 },
  ];
  const steps = (before: number | null, after: number | null, startsAt = FEB) =>
    effectiveSteps({ before, after, startsAt, general });

  it('counts what the Market has now and what it will have', () => {
    expect(steps(10, null)).toEqual([
      { startsAt: FEB, before: 10, after: 7 },
      { startsAt: MAR, before: 10, after: 21 },
    ]);
    // Better today and worse from March on: worse.
    expect(sellerChangeDirection('payout-hold-carrier', steps(10, null))).toBe('worse');
    expect(sellerChangeDirection('payout-hold-carrier', steps(30, null))).toBe('better');
    expect(sellerChangeDirection('payout-hold-carrier', steps(null, 7))).toBe('better');
  });

  it('is one step when the Market changes nothing for this seller', () => {
    expect(steps(10, 12)).toEqual([{ startsAt: FEB, before: 10, after: 12 }]);
    expect(steps(10, null, MAR)).toEqual([{ startsAt: MAR, before: 10, after: 21 }]);
  });
});
