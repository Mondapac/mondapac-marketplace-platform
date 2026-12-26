import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  inForceAt,
  parseReason,
  parseVersionDraft,
  ratesFromStored,
  startIssue,
  startOfDay,
  stateOf,
  tableOf,
  versionSubject,
  type DatedRates,
  type RateTable,
} from './rate-version';

const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const BRISBANE = 'Australia/Brisbane';
const id = (n: number): Id<'TaxStrategy'> => {
  const parsed = parseId<'TaxStrategy'>(
    `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
  );
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const RATES: RateTable = {
  categoryRatesBps: { taxable: 1000, gst_free: 0 },
  deliveryRateBps: 1000,
  commissionRateBps: 1000,
  defaultRateBps: 1000,
};
const BODY = { name: ' GST from July ', ...RATES, startsOn: '2027-07-01' };
const MARKET = { categoryCodes: ['taxable', 'gst_free'], timeZone: BRISBANE };
const dated = (n: number, startsAt: string | null, more: Partial<DatedRates> = {}): DatedRates => ({
  id: id(n),
  status: 'scheduled',
  startsAt: startsAt === null ? null : Temporal.Instant.from(startsAt),
  rates: RATES,
  unnamedCategoryRateBps: startsAt === null ? 1000 : null,
  ...more,
});

describe('startOfDay', () => {
  it.each([
    ['2027-07-01', BRISBANE, '2027-06-30T14:00:00Z'],
    // Daylight saving: the same clock time, another instant.
    ['2027-07-01', 'Australia/Sydney', '2027-06-30T14:00:00Z'],
    ['2027-01-01', 'Australia/Sydney', '2026-12-31T13:00:00Z'],
    // The day the clocks change, and a zone whose midnight does not exist that day.
    ['2027-10-03', 'Australia/Sydney', '2027-10-02T14:00:00Z'],
    ['2018-11-04', 'America/Sao_Paulo', '2018-11-04T03:00:00Z'],
  ])('%s in %s starts at %s', (day, zone, instant) => {
    expect(startOfDay(day, zone)?.toString()).toBe(instant);
  });

  it.each(['2027-02-30', '2027-7-1', '2027-07-01T00:00', '', null, 20270701])(
    'refuses %j',
    (day) => {
      expect(startOfDay(day, BRISBANE)).toBeNull();
    },
  );
});

describe('startIssue', () => {
  it('refuses the past, the next minute, and a start more than ten years ahead', () => {
    expect(startIssue(NOW, NOW)).toBe('past');
    expect(startIssue(NOW.add({ minutes: 1 }), NOW)).toBe('past');
    expect(startIssue(NOW.add({ milliseconds: 60_001 }), NOW)).toBeNull();
    expect(startIssue(NOW.add({ hours: 24 * 3660 }), NOW)).toBe('range');
  });
});

describe('parseVersionDraft', () => {
  it('builds a draft that starts at midnight of the Market, and one that starts at once', () => {
    expect(parseVersionDraft(BODY, MARKET, NOW)).toEqual({
      ok: true,
      value: {
        name: 'GST from July',
        rates: RATES,
        start: { now: false, at: Temporal.Instant.from('2027-06-30T14:00:00Z') },
      },
    });
    expect(
      parseVersionDraft({ name: BODY.name, ...RATES, startsNow: true }, MARKET, NOW),
    ).toMatchObject({
      ok: true,
      value: { start: { now: true } },
    });
  });

  it.each([
    [{ name: ' ' }, 'name', 'length'],
    [{ name: 'x'.repeat(81) }, 'name', 'length'],
    [{ name: 'a\u0007b' }, 'name', 'length'],
    [{ deliveryRateBps: 5001 }, 'deliveryRateBps', 'range'],
    [{ commissionRateBps: -1 }, 'commissionRateBps', 'range'],
    [{ defaultRateBps: '1000' }, 'defaultRateBps', 'range'],
    [{ defaultRateBps: 10.5 }, 'defaultRateBps', 'range'],
    // A version names every category: a missing one is refused, never filled in.
    [{ categoryRatesBps: { taxable: 1000 } }, 'categoryRatesBps.gst_free', 'range'],
    [
      { categoryRatesBps: { ...RATES.categoryRatesBps, alcohol: 0 } },
      'categoryRatesBps.alcohol',
      'unknown-category',
    ],
    [{ categoryRatesBps: [] }, 'categoryRatesBps', 'type'],
    [{ startsOn: undefined }, 'startsOn', 'format'],
    [{ startsOn: '2026-12-25' }, 'startsOn', 'past'],
    [{ startsOn: '2099-01-01' }, 'startsOn', 'range'],
    [{ startsNow: true }, 'startsOn', 'not-with-now'],
  ])('refuses %j', (change, path, code) => {
    const result = parseVersionDraft({ ...BODY, ...change }, MARKET, NOW);
    expect(result).toEqual({ ok: false, error: [{ path, code }] });
  });

  it('refuses a body that is no object, and does not take a rate from the prototype', () => {
    expect(parseVersionDraft(null, MARKET, NOW).ok).toBe(false);
    const market = { ...MARKET, categoryCodes: ['constructor'] };
    expect(parseVersionDraft({ ...BODY, categoryRatesBps: {} }, market, NOW)).toMatchObject({
      error: [{ path: 'categoryRatesBps.constructor', code: 'range' }],
    });
  });
});

describe('parseReason', () => {
  it('trims a reason and refuses a short, a long and an unprintable one', () => {
    expect(parseReason('  Agreed with the adviser.\n')).toBe('Agreed with the adviser.');
    // An emoji is one character, as in the database.
    for (const bad of [
      'Too short',
      '\u{1F600}'.repeat(5),
      'x'.repeat(501),
      'Agreed with\u0000 the adviser',
      7,
      null,
    ]) {
      expect(parseReason(bad)).toBeNull();
    }
  });
});

describe('stored rates', () => {
  it('reads a stored table, and a damaged one as null', () => {
    expect(ratesFromStored(RATES)).toEqual(RATES);
    expect(ratesFromStored({ ...RATES, categoryRatesBps: { taxable: 9999 } })).toBeNull();
    expect(ratesFromStored({ ...RATES, categoryRatesBps: null })).toBeNull();
    expect(ratesFromStored({ ...RATES, deliveryRateBps: null })).toBeNull();
  });

  it('gives a category the version does not name the built-in rate, or what the old one charged', () => {
    const builtIn = { ...RATES, categoryRatesBps: { taxable: 1000, gst_free: 0, late: 300 } };
    expect(tableOf(dated(1, '2026-01-01T00:00:00Z'), builtIn)?.categoryRatesBps.late).toBe(300);
    expect(tableOf(dated(1, null), builtIn)?.categoryRatesBps.late).toBe(1000);
    expect(tableOf(dated(1, null, { rates: null }), builtIn)).toBeNull();
  });
});

describe('the version in force', () => {
  const takenOver = dated(1, null);
  const past = dated(2, '2026-07-01T00:00:00Z');
  const last = dated(3, '2026-12-25T10:00:00Z');
  const next = dated(4, '2027-07-01T00:00:00Z');
  const cancelled = dated(5, '2026-12-01T00:00:00Z', { status: 'cancelled' });
  const all = [next, takenOver, last, cancelled, past];

  it('is the one with the latest start, whatever the order they were made in', () => {
    expect(inForceAt(all, NOW)?.id).toBe(last.id);
    expect(inForceAt([...all].reverse(), NOW)?.id).toBe(last.id);
    // The very instant of the start belongs to the new version.
    expect(inForceAt(all, NOW.subtract({ milliseconds: 1 }))?.id).toBe(past.id);
    expect(inForceAt(all, Temporal.Instant.from('2020-01-01T00:00:00Z'))?.id).toBe(takenOver.id);
    expect(inForceAt([next, cancelled], NOW)).toBeNull();
  });

  it('names the state of each', () => {
    expect(all.map((version) => stateOf(version, last.id, NOW))).toEqual([
      'scheduled',
      'ended',
      'in-force',
      'cancelled',
      'ended',
    ]);
    expect(stateOf(dated(6, null, { status: 'retired' }), last.id, NOW)).toBe('retired');
  });
});

it('binds a two-step code to one version of one row', () => {
  expect(versionSubject({ id: id(1), version: 3 })).toBe(`${id(1)}:3`);
});
