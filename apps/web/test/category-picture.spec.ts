import { describe, expect, it, vi } from 'vitest';
import { categoryPictureUrl, isCategoryPicturePath } from '../src/storefront/category-picture.ts';
import { categoriesPath, languageCodeOf, languageQuery } from '../src/storefront/language-query.ts';

vi.mock('server-only', () => ({}));

// Panel-site links PR 5: the URL of a category picture, and the language of the tree read.

const BASE = '/catalog/category-images/AU/01990000-0000-7000-8000-0000000000aa';
const MEDIA = 'https://media.example';

describe('category picture URL', () => {
  it("puts the API's path on the media origin, in the size the place draws", () => {
    expect(categoryPictureUrl(`${BASE}/medium`, MEDIA)).toBe(`${MEDIA}${BASE}/thumb`);
    expect(categoryPictureUrl(`${BASE}/thumb`, MEDIA, 'large')).toBe(`${MEDIA}${BASE}/large`);
  });

  it.each([
    null,
    undefined,
    42,
    '',
    'https://evil.example/x.jpg',
    `//evil.example${BASE}/medium`,
    `${BASE}/zoom`,
    `${BASE}/medium?x=1`,
    `${BASE}/../medium`,
    '/catalog/category-images/au/01990000-0000-7000-8000-0000000000aa/medium',
    '/catalog/brand-images/AU/01990000-0000-7000-8000-0000000000aa/medium',
  ])('has no picture for %j (an old API answers null)', (value) => {
    expect(isCategoryPicturePath(value)).toBe(false);
    expect(categoryPictureUrl(value, MEDIA)).toBeUndefined();
  });

  it('has no picture while no media origin is set', () => {
    expect(categoryPictureUrl(`${BASE}/medium`, null)).toBeUndefined();
  });
});

describe('language of an API read', () => {
  it("takes the code out of the request's locale, whatever Intl extensions it carries", () => {
    expect(languageCodeOf('fa-u-ca-gregory-nu-latn')).toBe('fa');
    expect(languageCodeOf('fa')).toBe('fa');
    expect(languageCodeOf('en-u-ca-gregory-nu-latn')).toBeNull();
    expect(languageCodeOf('en')).toBeNull();
    expect(languageCodeOf('FA!')).toBeNull();
  });

  it('asks for a language only when it is not the default', () => {
    expect(languageQuery('fa-u-ca-gregory-nu-latn')).toBe('?language=fa');
    expect(languageQuery('en-u-ca-gregory-nu-latn')).toBe('');
    expect(categoriesPath('fa-u-ca-gregory-nu-latn')).toBe('catalog/categories?locale=fa');
    expect(categoriesPath('en-u-ca-gregory-nu-latn')).toBe('catalog/categories');
    expect(categoriesPath()).toBe('catalog/categories');
  });
});
