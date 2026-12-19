import { parseHandledAllergens, sameAllergens } from './handled-allergens';

describe('the allergens handled on site (decision P2)', () => {
  it('keeps known codes once, in the shared list order', () => {
    expect(parseHandledAllergens(['sesame', 'peanut', 'milk'])).toEqual({
      ok: true,
      value: ['peanut', 'milk', 'sesame'],
    });
    expect(parseHandledAllergens([])).toEqual({ ok: true, value: [] });
  });

  it('refuses a non-list, an unknown code, a repeat and too many codes, never echoing a value', () => {
    expect(parseHandledAllergens('milk')).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'handledAllergens', code: 'type' }] },
    });
    expect(parseHandledAllergens(['milk', 'Milk', 7, 'milk'])).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'handledAllergens.1', code: 'unknown' },
          { path: 'handledAllergens.2', code: 'unknown' },
          { path: 'handledAllergens.3', code: 'duplicate' },
        ],
      },
    });
    expect(parseHandledAllergens(Array.from({ length: 33 }, () => 'milk'))).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'handledAllergens', code: 'size' }] },
    });
  });

  it('compares two stored lists', () => {
    expect(sameAllergens(['egg', 'milk'], ['egg', 'milk'])).toBe(true);
    expect(sameAllergens(['egg'], ['egg', 'milk'])).toBe(false);
  });
});
