import { describe, expect, it } from 'vitest';
import { slugFormatOk, suggestSlug } from './slug.ts';

describe('suggestSlug', () => {
  it.each([
    ['Kuraby Fresh', 'kuraby-fresh'],
    ['  Café  Naïve & Co. ', 'cafe-naive-co'],
    ['---', ''],
    ['A'.repeat(80), 'a'.repeat(50)],
    [`${'a'.repeat(49)} b`, 'a'.repeat(49)],
  ])('turns %j into %j', (name, slug) => {
    expect(suggestSlug(name)).toBe(slug);
  });

  it('leaves the claim words of the Market out', () => {
    expect(suggestSlug('Noor Halal & Vegan Mart', ['halal', 'vegan'])).toBe('noor-mart');
    expect(suggestSlug('Halal', ['halal'])).toBe('');
    // A long word also inside a longer one, a short one only as a whole part.
    expect(suggestSlug('HalalMart Noor', ['halal'])).toBe('noor');
    expect(suggestSlug('Coffee Bio Symbiosis', ['bio'])).toBe('coffee-symbiosis');
  });
});

describe('slugFormatOk', () => {
  it.each([
    ['abc', true],
    ['kuraby-fresh', true],
    ['ab', false],
    ['-abc', false],
    ['abc-', false],
    ['a--b', false],
    ['ABC', false],
    ['a_b', false],
    ['a'.repeat(51), false],
  ])('%j is %s', (slug, ok) => {
    expect(slugFormatOk(slug)).toBe(ok);
  });
});
