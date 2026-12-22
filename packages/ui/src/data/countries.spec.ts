import { describe, expect, it } from 'vitest';
import { COUNTRY_OPTIONS, countryName } from './countries.ts';

describe('the country list', () => {
  it('holds each ISO 3166-1 alpha-2 code once, each with a name of its own', () => {
    expect(COUNTRY_OPTIONS).toHaveLength(249);
    expect(new Set(COUNTRY_OPTIONS.map((country) => country.value)).size).toBe(249);
    expect(new Set(COUNTRY_OPTIONS.map((country) => country.label)).size).toBe(249);
    for (const { value, label } of COUNTRY_OPTIONS) {
      expect(value).toMatch(/^[A-Z]{2}$/);
      expect(label.trim()).not.toBe('');
      expect(label).not.toBe(value);
    }
  });

  it('is in the order of the names', () => {
    const labels = COUNTRY_OPTIONS.map((country) => country.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('names a code in any case, and gives an unknown code back', () => {
    expect(countryName('FK')).toBe('Falkland Islands');
    expect(countryName('au')).toBe('Australia');
    expect(countryName('XX')).toBe('XX');
  });
});
