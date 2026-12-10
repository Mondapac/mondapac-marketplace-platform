import type { Id } from '@mondapac/shared-kernel';
import {
  effectiveAgeRules,
  minimumAgeFor,
  minimumAgeOf,
  regionOf,
  type CategoryAgeRule,
} from './category-age-rule';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as Id<'Category'>;
const rule = (c: number, regionCode: string | null, minimumAge: 16 | 18 | 21): CategoryAgeRule => ({
  categoryId: id(c),
  regionCode,
  minimumAge,
});

describe('category age rules', () => {
  it('reads the region against the Market list for two Market fixtures', () => {
    expect(regionOf(null, ['QLD'])).toEqual({ ok: true, value: null });
    expect(regionOf('', [])).toEqual({ ok: true, value: null });
    expect(regionOf('QLD', ['ACT', 'QLD'])).toEqual({ ok: true, value: 'QLD' });
    // A synthetic Market with other regions and none.
    expect(regionOf('AUK', ['AUK', 'WGN'])).toEqual({ ok: true, value: 'AUK' });
    expect(regionOf('QLD', ['AUK'])).toEqual({
      ok: false,
      error: { code: 'age-rule.region-unknown' },
    });
    expect(regionOf('QLD', [])).toEqual({ ok: false, error: { code: 'age-rule.region-unknown' } });
    expect(regionOf(7, ['QLD']).ok).toBe(false);
  });

  it('accepts only the listed ages', () => {
    expect(minimumAgeOf(18)).toEqual({ ok: true, value: 18 });
    expect(minimumAgeOf(17).ok).toBe(false);
    expect(minimumAgeOf('18').ok).toBe(false);
  });

  it('inherits from ancestors; the highest age wins per region, the nearest on a tie', () => {
    const chain = [id(1), id(2), id(3)];
    const rules = [
      rule(3, null, 18),
      rule(2, 'QLD', 18),
      rule(1, 'QLD', 21),
      rule(3, 'NSW', 16),
      rule(2, 'NSW', 16),
      rule(9, 'VIC', 21), // not in the chain
    ];
    expect(effectiveAgeRules(chain, rules)).toEqual([
      { regionCode: null, minimumAge: 18, categoryId: id(3) },
      { regionCode: 'NSW', minimumAge: 16, categoryId: id(2) },
      { regionCode: 'QLD', minimumAge: 21, categoryId: id(1) },
    ]);
  });

  it('answers the age for a region: whole-Market and region rules both apply', () => {
    const effective = effectiveAgeRules([id(1)], [rule(1, 'QLD', 18)]);
    expect(minimumAgeFor(effective, 'QLD')).toBe(18);
    expect(minimumAgeFor(effective, 'NSW')).toBe(0);
    expect(minimumAgeFor(effective, null)).toBe(0);
    const whole = effectiveAgeRules([id(1)], [rule(1, null, 18), rule(1, 'QLD', 21)]);
    expect(minimumAgeFor(whole, 'NSW')).toBe(18);
    expect(minimumAgeFor(whole, 'QLD')).toBe(21);
  });
});
