import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  chainAt,
  changeReason,
  directionsOf,
  directionOf,
  earliestDay,
  fieldsOf,
  hasStarted,
  isTooFar,
  isWorseForSellers,
  noticeHoursOf,
  parseCommissionValue,
  previewSales,
  sameValue,
  startOfDay,
  type MarketCommissionSetting,
  type MarketCommissionVersion,
} from './market-commission-change';

// What an admin may change about the Market's commission, which way it goes for sellers, how long it
// waits, and what it would have done to the last sales (ADR-0077).

const RULE = { reductionBps: 5000, floorBps: 300, months: 12 };
const at = (iso: string) => Temporal.Instant.from(iso);
const BRISBANE = 'Australia/Brisbane';
const CAP = 100_000;
const parse = (setting: MarketCommissionSetting, raw: unknown) =>
  parseCommissionValue(fieldsOf(setting, CAP), raw);

describe('a commission value an admin asks for', () => {
  it('takes exactly the numbers of its setting, in their limits', () => {
    expect(parse('general-rate', { rateBps: 0 }).value).toEqual({ rateBps: 0 });
    expect(parse('general-rate', { rateBps: 3000 }).value).toEqual({
      rateBps: 3000,
    });
    expect(parse('exclusive-customer', RULE).value).toEqual(RULE);
    expect(parse('dispute-lead-days', { leadDays: 14 }).value).toEqual({ leadDays: 14 });
  });

  it.each([
    ['general-rate', { rateBps: 3001 }, ['value.rateBps']],
    ['general-rate', { rateBps: -1 }, ['value.rateBps']],
    ['general-rate', { rateBps: 15.5 }, ['value.rateBps']],
    ['general-rate', { rateBps: '1500' }, ['value.rateBps']],
    ['general-rate', { rateBps: 1500, months: 3 }, ['value']],
    ['general-rate', null, ['value']],
    ['general-rate', [1500], ['value']],
    ['exclusive-customer', { ...RULE, reductionBps: 0 }, ['value.reductionBps']],
    ['exclusive-customer', { ...RULE, reductionBps: 10_001 }, ['value.reductionBps']],
    ['exclusive-customer', { ...RULE, months: 61 }, ['value.months']],
    ['exclusive-customer', { reductionBps: 5000 }, ['value.floorBps', 'value.months']],
    ['payout-hold-carrier', { number: 6 }, ['value.number']],
    ['payout-hold-carrier', { number: 61 }, ['value.number']],
    ['payout-minimum', { number: CAP + 1 }, ['value.number']],
    ['payout-minimum', { number: 0 }, ['value.number']],
    ['payout-days', { number: 0 }, ['value.number']],
    ['payout-days', { number: 128 }, ['value.number']],
    ['payout-time', { number: 1440 }, ['value.number']],
    ['payout-approval', { number: 2 }, ['value.number']],
    ['dispute-lead-days', { leadDays: 0 }, ['value.leadDays']],
    ['dispute-lead-days', { leadDays: 15 }, ['value.leadDays']],
    ['dispute-lead-days', { leadDays: 3, rateBps: 1500 }, ['value']],
  ] as const)('refuses %s %j', (setting, raw, paths) => {
    const parsed = parse(setting, raw);
    expect(parsed.value).toBeNull();
    expect(parsed.issues?.map(({ path }) => path)).toEqual(paths);
  });

  it('knows for every field which way is worse for sellers', () => {
    const rate = (from: number, to: number) =>
      isWorseForSellers('general-rate', { rateBps: from }, { rateBps: to });
    expect([rate(1500, 1600), rate(1500, 1400)]).toEqual([true, false]);
    const rule = (over: Partial<typeof RULE>) =>
      isWorseForSellers('exclusive-customer', RULE, { ...RULE, ...over });
    expect([rule({ reductionBps: 4000 }), rule({ reductionBps: 6000 })]).toEqual([true, false]);
    expect([rule({ floorBps: 400 }), rule({ floorBps: 200 })]).toEqual([true, false]);
    expect([rule({ months: 11 }), rule({ months: 13 })]).toEqual([true, false]);
  });

  it('waits the longest of its fields when it is mixed', () => {
    const mixed = { ...RULE, reductionBps: 6000, months: 6 };
    expect(directionsOf('exclusive-customer', RULE, mixed)).toEqual([
      { field: 'reductionBps', direction: 'better' },
      { field: 'floorBps', direction: 'same' },
      { field: 'months', direction: 'worse' },
    ]);
    expect(noticeHoursOf(directionOf('exclusive-customer', RULE, mixed))).toBe(720);
    expect(noticeHoursOf('better')).toBe(72);
    expect(noticeHoursOf('neutral')).toBe(0);
    expect(isWorseForSellers('exclusive-customer', null, RULE)).toBe(false);
    expect(isWorseForSellers('exclusive-customer', RULE, null)).toBe(true);
    expect(sameValue('exclusive-customer', RULE, { ...RULE })).toBe(true);
  });

  it('is neither worse nor better for the lead days of disputes, and waits for nothing', () => {
    for (const leadDays of [1, 5, 14]) {
      const [before, after] = [{ leadDays: 3 }, { leadDays }];
      const directions = directionsOf('dispute-lead-days', before, after);
      expect(directions).toEqual([{ field: 'leadDays', direction: 'neutral' }]);
      expect(noticeHoursOf(directionOf('dispute-lead-days', before, after))).toBe(0);
      expect(isWorseForSellers('dispute-lead-days', before, after)).toBe(false);
    }
    expect(sameValue('dispute-lead-days', { leadDays: 3 }, { leadDays: 3 })).toBe(true);
    expect(sameValue('dispute-lead-days', { leadDays: 3 }, { leadDays: 4 })).toBe(false);
  });
});

describe('when a change starts', () => {
  it('is midnight of a real day in the zone of the Market', () => {
    expect(startOfDay('2027-03-01', BRISBANE)).toEqual(at('2027-02-28T14:00:00Z'));
    // The day that summer time ends or begins has a midnight too.
    expect(startOfDay('2027-10-03', 'Australia/Sydney')).toEqual(at('2027-10-02T14:00:00Z'));
    for (const day of ['2027-02-29', '2027-2-1', '2027-03-01T00:00', '', 20270301, null]) {
      expect(startOfDay(day, BRISBANE)).toBeNull();
    }
  });

  it('is the first midnight with the whole notice before it', () => {
    const day = (hours: number, now: string) => earliestDay(hours, at(now), BRISBANE).toString();
    expect(day(720, '2027-01-10T02:00:00Z')).toBe('2027-02-10');
    // Two minutes more than the notice are kept for the decision itself.
    expect(day(72, '2027-01-10T13:58:00Z')).toBe('2027-01-14');
    expect(day(72, '2027-01-10T13:58:01Z')).toBe('2027-01-15');
    // Without a notice: the next midnight.
    expect(day(0, '2027-01-10T02:00:00Z')).toBe('2027-01-11');
  });

  it('is at most a year ahead, and can be stopped until two minutes before', () => {
    const now = at('2027-01-10T00:00:00Z');
    expect(isTooFar(at('2028-01-11T00:00:00Z'), now)).toBe(false);
    expect(isTooFar(at('2028-01-11T00:00:01Z'), now)).toBe(true);
    expect(hasStarted(at('2027-01-10T00:02:01Z'), now)).toBe(false);
    expect(hasStarted(at('2027-01-10T00:02:00Z'), now)).toBe(true);
  });
});

it('takes a reason of 10 to 500 characters without control characters', () => {
  expect(changeReason('  Agreed for 2027.  ')).toBe('Agreed for 2027.');
  expect(changeReason('two\nlines of text')).toBe('two\nlines of text');
  for (const raw of [
    'too short',
    'x'.repeat(501),
    'hidden \u202e text',
    'a\u0000 long reason',
    7,
  ]) {
    expect(changeReason(raw)).toBeNull();
  }
});

describe('the chain of one setting', () => {
  const version = (id: string, startsAt: string | null): MarketCommissionVersion => ({
    id: id as Id<'MarketCommissionVersion'>,
    setting: 'general-rate',
    value: { rateBps: 1500 },
    startsAt: startsAt === null ? null : at(startsAt),
    supersedesId: null,
    createdAt: at('2027-01-01T00:00:00Z'),
    scheduledBy: null,
    reason: null,
    cancelled: null,
  });
  const chain = [
    version('c', '2027-03-01T00:00:00Z'),
    version('a', null),
    version('b', '2027-02-01T00:00:00Z'),
  ];

  it('has the last version that started and the one that waits', () => {
    const ids = (now: string) => {
      const { current, next } = chainAt(chain, at(now));
      return [current?.id, next?.id];
    };
    expect(ids('2027-01-31T23:59:59Z')).toEqual(['a', 'b']);
    expect(ids('2027-02-01T00:00:00Z')).toEqual(['b', 'c']);
    expect(ids('2027-03-01T00:00:00Z')).toEqual(['c', undefined]);
    expect(chainAt([], at('2027-03-01T00:00:00Z'))).toEqual({ current: null, next: null });
  });

  it('is damaged without its first version, whatever has started', () => {
    for (const now of ['2027-01-01T00:00:00Z', '2027-04-01T00:00:00Z']) {
      expect(() => chainAt([chain[0]!, chain[2]!], at(now))).toThrow(
        'commission-payouts.market-commission-invalid',
      );
    }
  });
});

describe('the preview on the last sales', () => {
  const line = {
    ownRate: false,
    standardRateBps: null,
    categoryDifferenceBps: null,
    rewarded: false,
    lines: 1,
    base: 10_000n,
  };
  const sales = [
    { ...line, lines: 3 },
    { ...line, ownRate: true, base: 99_999n },
    { ...line, standardRateBps: 1500, base: 20_000n },
    { ...line, rewarded: true, lines: 2, base: 5_000n },
  ];

  it('moves the general rate for ordinary and exclusive lines, apart from sellers with an own rate', () => {
    const values = { before: { rateBps: 1500 }, after: { rateBps: 1600 }, rule: RULE };
    expect(previewSales('general-rate', values, sales)).toEqual({
      standard: { lines: 3, base: 10_000n, now: 1_500n, after: 1_600n },
      exclusive: { lines: 1, base: 20_000n, now: 1_500n, after: 1_600n },
      rewarded: { lines: 2, base: 5_000n },
    });
  });

  it('keeps the points of a category on both sides, never under 0', () => {
    const values = { before: { rateBps: 1500 }, after: { rateBps: 1600 }, rule: RULE };
    const inCategory = [
      { ...line, categoryDifferenceBps: -500 },
      { ...line, categoryDifferenceBps: -1550 },
      { ...line, categoryDifferenceBps: 300, standardRateBps: 1800 },
    ];
    expect(previewSales('general-rate', values, inCategory)).toMatchObject({
      standard: { lines: 2, base: 20_000n, now: 1_000n, after: 1_150n },
      exclusive: { lines: 1, base: 10_000n, now: 900n, after: 950n },
    });
  });

  it('moves only the lines of exclusive customers for their rule', () => {
    const values = { before: RULE, after: { ...RULE, reductionBps: 9000 }, rule: RULE };
    expect(previewSales('exclusive-customer', values, sales)).toEqual({
      standard: null,
      // 10 % of 15 % is 1.5 %, so the floor of 3 % holds.
      exclusive: { lines: 1, base: 20_000n, now: 1_500n, after: 600n },
      rewarded: { lines: 0, base: 0n },
    });
  });
});
