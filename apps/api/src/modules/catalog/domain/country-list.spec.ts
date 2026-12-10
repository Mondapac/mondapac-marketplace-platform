import { countryListSuggestions } from './country-list-suggestion';
import {
  countryListOptions,
  countryListValueOf,
  ISO_COUNTRIES,
  MULTIPLE_COUNTRIES,
  ORIGIN_ATTRIBUTE,
} from './iso-countries';

describe('the country of origin list (core group plan, phase 3)', () => {
  it('holds every ISO country in English name order, then "Multiple countries", all active', () => {
    const options = countryListOptions(['en']);
    expect(options).toHaveLength(ISO_COUNTRIES.length + 1);
    expect(options.length).toBeLessThanOrEqual(300);
    expect(options.map((option) => option.position)).toEqual(options.map((_, n) => n));
    expect(options.every((option) => option.active)).toBe(true);
    expect(options.at(-1)).toMatchObject({
      code: MULTIPLE_COUNTRIES,
      labels: { en: 'Multiple countries' },
    });
    expect(new Set(options.map((option) => option.code)).size).toBe(options.length);
    const english = options.slice(0, -1).map((option) => option.labels['en']!);
    expect(options[0]!.code).toBe('af');
    expect(english.every((name) => name.trim() === name && name !== '')).toBe(true);
  });

  it('labels each value in every locale of the Market (AU en; ZZ ja and en)', () => {
    const au = countryListOptions(['en']).find((option) => option.code === 'au');
    expect(au?.labels).toEqual({ en: 'Australia' });
    const zz = countryListOptions(['ja', 'en']);
    const japan = zz.find((option) => option.code === 'jp');
    expect(Object.keys(japan!.labels)).toEqual(['ja', 'en']);
    expect(japan!.labels['en']).toBe('Japan');
    expect(japan!.labels['ja']).not.toBe('');
    expect(zz.at(-1)!.labels).toEqual({ ja: 'Multiple countries', en: 'Multiple countries' });
  });

  it('falls back to the English name for a locale the runtime cannot name', () => {
    const options = countryListOptions(['x-bogus-tag-that-is-not-a-locale']);
    expect(options.find((option) => option.code === 'nz')!.labels).toEqual({
      'x-bogus-tag-that-is-not-a-locale': 'New Zealand',
    });
  });

  it.each([
    ['AU', 'au'],
    [' new zealand ', 'nz'],
    ['Iran', 'ir'],
    ['Multiple countries', MULTIPLE_COUNTRIES],
    ['various', MULTIPLE_COUNTRIES],
    ['Made in Australia', null],
    ['', null],
  ])('reads the stored text %j as %j', (text, value) => {
    expect(countryListValueOf(text)).toBe(value);
  });
});

describe('countryListSuggestions', () => {
  const list = countryListOptions(['en']);
  const field = { code: ORIGIN_ATTRIBUTE, dataType: 'select', options: list };
  const content = (value: unknown) => ({ attributeValues: { [ORIGIN_ATTRIBUTE]: value } });

  it('offers the list value for an old free text, with the text it came from', () => {
    expect(countryListSuggestions([field], content('Malaysia'))).toEqual([
      { code: ORIGIN_ATTRIBUTE, from: 'Malaysia', value: 'my' },
    ]);
    expect(countryListSuggestions([field], content('mixed'))).toEqual([
      { code: ORIGIN_ATTRIBUTE, from: 'mixed', value: MULTIPLE_COUNTRIES },
    ]);
  });

  it('offers no value for a text that names no country, so the form clears it', () => {
    expect(countryListSuggestions([field], content('Made on a farm'))).toEqual([
      { code: ORIGIN_ATTRIBUTE, from: 'Made on a farm', value: null },
    ]);
  });

  it('offers nothing for a value already on the list or no text value', () => {
    expect(countryListSuggestions([field], content('au'))).toEqual([]);
    expect(countryListSuggestions([field], content(['au']))).toEqual([]);
    expect(countryListSuggestions([field], { attributeValues: {} })).toEqual([]);
    expect(countryListSuggestions([field], null)).toEqual([]);
  });

  it('offers nothing while the field is still text, and no value for one the list has dropped', () => {
    expect(
      countryListSuggestions([{ ...field, dataType: 'text', options: [] }], content('Malaysia')),
    ).toEqual([]);
    expect(
      countryListSuggestions(
        [{ ...field, options: list.filter((option) => option.code !== 'my') }],
        content('Malaysia'),
      ),
    ).toEqual([{ code: ORIGIN_ATTRIBUTE, from: 'Malaysia', value: null }]);
  });
});
