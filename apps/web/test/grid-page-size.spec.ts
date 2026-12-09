import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_PAGE_SIZE, BRAND_PREVIEW_SIZE } from '../src/storefront/brands.ts';
import { LISTING_PAGE_SIZE } from '../src/storefront/catalog.ts';
import { STORE_PAGE_SIZE } from '../src/storefront/store-products.ts';

// A page of cards ends on a full row at every column count of the product grids; a partial last
// row beside a "Next" link looked like paging with room to spare.
const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

function columnsOf(selector: string): number[] {
  const found = new Set<number>();
  const rule = new RegExp(
    `(?:^|\\n)\\s*${selector.replace('.', '\\.')}\\s*\\{[^}]*?grid-template-columns:\\s*repeat\\((\\d+),`,
    'gu',
  );
  for (const m of css.matchAll(rule)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

describe.each(['.grid', '.shop-grid'])('%s column steps', (selector) => {
  it('has the five steps', () => {
    expect(columnsOf(selector)).toEqual([2, 3, 4, 6, 8]);
  });
  it.each([
    ['listing', LISTING_PAGE_SIZE],
    ['store products', STORE_PAGE_SIZE],
    ['brand page', BRAND_PAGE_SIZE],
  ])('%s page size fills whole rows', (_name, size) => {
    for (const columns of columnsOf(selector)) expect(size % columns).toBe(0);
  });
});

it('the brand preview fills whole rows up to six columns', () => {
  for (const columns of [2, 3, 4, 6]) expect(BRAND_PREVIEW_SIZE % columns).toBe(0);
});
