import { parseMarketDay } from './facts';
import {
  registrationWarningOf,
  twelveMonthsUntil,
  type RegistrationWarningRule,
  type SellerTaxDay,
} from './registration-warning';

const TODAY = parseMarketDay('2026-12-27');
const NOTHING = { taxable: 0n, taxFree: 0n, unregistered: 0n, unrecorded: 0n, tax: 0n };
const row = (day: string, patch: Partial<SellerTaxDay>): SellerTaxDay => ({
  ...{ day: parseMarketDay(day), kind: 'sale', status: 'not-registered', ...NOTHING },
  ...patch,
});
const sale = (day: string, unregistered: bigint) => row(day, { unregistered });
const refund = (day: string, unregistered: bigint) => row(day, { kind: 'refund', unregistered });

// Two Markets' rules: another limit, share, treatment of refunds and number of days.
const AU: RegistrationWarningRule = {
  ...{ thresholdMinor: 7_500_000, warnFromPercent: 80 },
  ...{ refunds: 'not-subtracted', projectionDays: 90 },
};
const ZZ: RegistrationWarningRule = {
  ...{ thresholdMinor: 4_000_000, warnFromPercent: 75 },
  ...{ refunds: 'subtracted', projectionDays: 60 },
};

describe('the seller`s registration warning', () => {
  it('counts 12 months with today as the last day, also around a leap day', () => {
    expect(twelveMonthsUntil(TODAY)).toBe('2025-12-28');
    expect(twelveMonthsUntil(parseMarketDay('2028-02-29'))).toBe('2027-03-01');
    expect(twelveMonthsUntil(parseMarketDay('2028-02-28'))).toBe('2027-03-01');
    expect(twelveMonthsUntil(parseMarketDay('2029-02-28'))).toBe('2028-03-01');
  });

  it.each([
    ['AU', AU],
    ['ZZ', ZZ],
  ])('warns from the share of the limit, and says when the limit is reached (%s)', (_, rule) => {
    const limit = BigInt(rule.thresholdMinor);
    const from = (limit * BigInt(rule.warnFromPercent)) / 100n;
    // Sold on the first day that counts, so the pace of the last days is 0.
    const stateFor = (amount: bigint) =>
      registrationWarningOf([sale('2025-12-28', amount)], rule, TODAY)?.state ?? null;
    expect(stateFor(from - 1n)).toBeNull();
    expect(stateFor(from)).toBe('near');
    expect(stateFor(limit - 1n)).toBe('near');
    expect(stateFor(limit)).toBe('reached');
  });

  it('leaves out what is older than 12 months, and a day that has not come', () => {
    const rows = [sale('2025-12-27', 9_000_000n), sale('2026-12-28', 9_000_000n)];
    expect(registrationWarningOf(rows, AU, TODAY)).toBeNull();
    expect(registrationWarningOf([], AU, TODAY)).toBeNull();
  });

  it('warns of the next 12 months at the pace of the last days', () => {
    // 1,500,000 in 90 days is 6,083,333 in a year; the last 12 months are at 1,600,000.
    const rows = [sale('2026-01-05', 100_000n), sale('2026-12-01', 1_500_000n)];
    expect(registrationWarningOf(rows, AU, TODAY)).toEqual({
      state: 'expected',
      threshold: 7_500_000n,
      lastTwelveMonths: 1_600_000n,
      nextTwelveMonths: 6_083_333n,
      projectedFromDays: 90,
      refundsSubtracted: false,
    });
    // The first of the 90 days is 29 September.
    const edge = (day: string) =>
      registrationWarningOf([sale('2026-01-05', 1n), sale(day, 1_500_000n)], AU, TODAY);
    expect(edge('2026-09-29')?.state).toBe('expected');
    expect(edge('2026-09-28')).toBeNull();
  });

  it('spreads the sales of a new seller over its own days, and over 30 at least', () => {
    const daysOf = (first: string) =>
      registrationWarningOf([sale(first, 1_000_000n)], AU, TODAY)?.projectedFromDays;
    expect(daysOf('2026-12-27')).toBe(30);
    expect(daysOf('2026-11-18')).toBe(40);
    // One big first day is no year of such days.
    expect(registrationWarningOf([sale('2026-12-27', 400_000n)], AU, TODAY)).toBeNull();
  });

  it('takes refunds off only where the rule says so, and never goes below zero', () => {
    const rows = [sale('2026-01-05', 7_500_000n), refund('2026-01-20', 7_400_000n)];
    expect(registrationWarningOf(rows, AU, TODAY)).toMatchObject({
      ...{ state: 'reached', lastTwelveMonths: 7_500_000n, refundsSubtracted: false },
    });
    expect(registrationWarningOf(rows, { ...AU, refunds: 'subtracted' }, TODAY)).toBeNull();
    // Refunds of sales older than 12 months.
    const older = [sale('2026-01-05', 1n), refund('2026-12-20', 50n), sale('2026-12-27', 4n)];
    expect(registrationWarningOf(older, { ...ZZ, thresholdMinor: 1 }, TODAY)).toBeNull();
  });

  it('counts goods without tax: every part, and tax off only for a registered seller', () => {
    const of = (patch: Partial<SellerTaxDay>) =>
      registrationWarningOf([row('2026-01-05', patch)], AU, TODAY)?.lastTwelveMonths;
    const parts = { taxable: 8_800_000n, taxFree: 100n, unrecorded: 10n, tax: 800_000n };
    expect(of({ ...parts, status: 'registered' })).toBe(8_000_110n);
    // Nobody knew whether the seller was registered: if it was not, there is no tax in its price.
    expect(of({ ...parts, status: 'unknown' })).toBe(8_800_110n);
    expect(of({ unregistered: 8_000_000n })).toBe(8_000_000n);
  });
});
