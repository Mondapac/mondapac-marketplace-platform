import { describe, expect, it } from 'vitest';
import { convertCircles, convertModule, convertShelf, showcaseNameOf } from './convert-shelf.ts';

describe('convert a shelf to a showcase', () => {
  it('maps the sources a showcase has an equal for', () => {
    expect(convertShelf({ source: { kind: 'bestsellers' }, limit: 12 })?.settings).toMatchObject({
      source: { kind: 'bestsellers', window: '30d' },
      limit: 12,
      minimum: 4,
    });
    expect(convertShelf({ source: { kind: 'specials' } })?.settings.source).toEqual({
      kind: 'specials',
    });
    expect(convertShelf({ source: { kind: 'linked' } })?.settings.source).toEqual({
      kind: 'page-context',
    });
    expect(convertShelf({ source: { kind: 'category', id: 'c1' } })?.settings.source).toEqual({
      kind: 'category',
      categoryId: 'c1',
      includeSubcategories: true,
    });
    expect(convertShelf({ source: { kind: 'seller', id: 's1' } })?.settings.source).toEqual({
      kind: 'seller',
      sellerId: 's1',
    });
  });

  it('keeps the chosen products of a manual shelf in order', () => {
    const converted = convertShelf({ source: { kind: 'manual', productIds: ['a', 'b'] } });
    expect(converted?.settings.source).toEqual({ kind: 'chosen' });
    expect(converted?.chosen).toEqual(['a', 'b']);
  });

  it('refuses the sources with no showcase equal, and a source missing its id', () => {
    for (const kind of ['tag', 'recently-viewed', 'for-you', 'bought-together']) {
      expect(convertShelf({ source: { kind } })).toBeNull();
    }
    expect(convertShelf({ source: { kind: 'category' } })).toBeNull();
    expect(convertShelf({ source: { kind: 'manual', productIds: [] } })).toBeNull();
    expect(convertShelf({})).toBeNull();
  });

  it('brings the title and keeps the size inside what a showcase takes', () => {
    expect(
      convertShelf({ title: ' Fresh ', source: { kind: 'specials' }, limit: 2 })?.settings,
    ).toMatchObject({
      title: 'Fresh',
      limit: 4,
      minimum: 4,
    });
    expect(convertShelf({ source: { kind: 'specials' }, limit: 60 })?.settings.limit).toBe(24);
    expect(convertShelf({ source: { kind: 'specials' } })?.settings.title).toBeNull();
  });

  it('names the showcase after the page and the shelf, within 80 characters', () => {
    expect(showcaseNameOf('Home', 'Best sellers', 'Product shelf')).toBe('Home: Best sellers');
    expect(showcaseNameOf('Home', undefined, 'Product shelf')).toBe('Home: Product shelf');
    expect(showcaseNameOf('x'.repeat(100), 'y', 'z')).toHaveLength(80);
  });
});

describe('convert the home category strip to a category showcase', () => {
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];
  it('keeps the strip’s categories, in order, and its title', () => {
    expect(convertCircles({ title: 'Shop', categoryIds: ids })).toEqual({
      content: 'category',
      settings: { title: 'Shop', source: { kind: 'chosen' }, limit: 5, minimum: 4 },
      chosen: ids,
    });
  });
  it('shows at least four places and a minimum no larger than the list', () => {
    const two = convertCircles({ categoryIds: ['c1', 'c2'] });
    expect(two?.settings).toMatchObject({ title: null, limit: 4, minimum: 2 });
  });
  it('leaves a strip of the Market’s top-level categories as it is', () => {
    expect(convertCircles({})).toBeNull();
    expect(convertCircles({ categoryIds: [] })).toBeNull();
  });
  it('picks the conversion by module', () => {
    expect(convertModule('category-circles', { categoryIds: ids })?.content).toBe('category');
    expect(convertModule('product-shelf', { source: { kind: 'specials' } })?.content).toBe(
      'product',
    );
    expect(convertModule('banner', {})).toBeNull();
  });
});
