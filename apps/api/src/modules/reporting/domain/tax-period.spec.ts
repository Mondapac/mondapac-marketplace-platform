import { parseMarketDay } from './facts';
import { parseTaxPeriod, resolveTaxPeriod, TAX_PERIOD_IDS, type TaxPeriodId } from './tax-period';

const day = parseMarketDay;
const daysOf = (id: TaxPeriodId, today: string, startMonth: number | null) => {
  const resolved = resolveTaxPeriod(id, day(today), startMonth);
  return resolved.ok ? `${resolved.value.range.from} ${resolved.value.range.to}` : null;
};

describe('the periods of a tax report', () => {
  it.each([
    // July and April years share their quarters with the calendar year; a February one does not.
    ['quarter', '2026-12-27', 7, '2026-10-01 2026-12-27'],
    ['last-quarter', '2026-12-27', 7, '2026-07-01 2026-09-30'],
    ['quarter', '2026-01-01', 4, '2026-01-01 2026-01-01'],
    ['last-quarter', '2026-01-15', 4, '2025-10-01 2025-12-31'],
    ['quarter', '2026-01-15', 2, '2025-11-01 2026-01-15'],
    ['last-quarter', '2026-01-31', 2, '2025-08-01 2025-10-31'],
    ['quarter', '2026-05-31', null, '2026-04-01 2026-05-31'],
    ['month', '2026-03-31', 7, '2026-03-01 2026-03-31'],
    ['last-month', '2026-03-31', 7, '2026-02-01 2026-02-28'],
  ] as const)('%s on %s, the year from month %s', (id, today, startMonth, days) => {
    expect(daysOf(id, today, startMonth)).toBe(days);
  });

  it('reads a preset, a custom range, or nothing', () => {
    for (const period of TAX_PERIOD_IDS) {
      expect(parseTaxPeriod({ period })).toEqual({ ok: true, value: period });
    }
    expect(parseTaxPeriod({})).toEqual({ ok: true, value: null });
    const range = { from: '2026-07-01', to: '2026-09-30' };
    expect(parseTaxPeriod({ ...range, period: 'custom' })).toEqual({ ok: true, value: range });
    expect(parseTaxPeriod(range)).toEqual({ ok: true, value: range });
  });

  it.each([
    { period: '30d' },
    { period: 'custom' },
    { period: 'quarter', from: '2026-07-01', to: '2026-09-30' },
    { from: '2026-07-01' },
    { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-09-30', to: '2026-07-01' },
    { from: '2024-01-01', to: '2026-07-01' },
  ])('refuses %j', (query) => {
    expect(parseTaxPeriod(query).ok).toBe(false);
  });

  it('refuses a custom range that ends after today', () => {
    const range = { from: day('2026-12-01'), to: day('2026-12-28') };
    expect(resolveTaxPeriod(range, day('2026-12-27'), 7)).toEqual({
      ok: false,
      error: [{ path: 'to', code: 'future' }],
    });
  });
});
