import { describe, expect, it } from 'vitest';
import {
  PHONE_RELATED_ROWS,
  isSoldOutEverywhere,
  relatedRows,
} from '../src/storefront/related-rows.ts';
import type { ProductDetail, ShowcaseView } from '../src/storefront/types.ts';

const view = (id: string, over: Partial<ShowcaseView> = {}): ShowcaseView => ({
  id,
  content: 'product',
  layout: 'carousel',
  title: id,
  rows: 1,
  colour: { preset: 'plain' },
  compact: false,
  devices: 'all',
  card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true },
  items: [],
  tiles: [],
  ...over,
});

const similar = view('similar', { sourceKind: 'similar', titleKey: 'similar' });
const together = view('together', {
  sourceKind: 'bought-together',
  titleKey: 'bought-together',
  hideWhenSoldOut: true,
});
const brand = view('brand', { sourceKind: 'same-brand', titleKey: 'same-brand' });

const offer = (lowStock?: number) => ({ id: 'o', ...(lowStock === undefined ? {} : { lowStock }) });
const product = (
  offers: readonly (number | undefined)[],
  variants?: readonly (readonly (number | undefined)[])[],
) =>
  ({
    offers: offers.map(offer),
    ...(variants === undefined
      ? {}
      : {
          variants: variants.map((v, i) => ({ id: `v${i}`, inStock: true, offers: v.map(offer) })),
        }),
  }) as unknown as ProductDetail;

describe('isSoldOutEverywhere', () => {
  it('is true only when every offer of every Variant is at zero', () => {
    expect(isSoldOutEverywhere(product([0, 0]))).toBe(true);
    expect(isSoldOutEverywhere(product([0, 3]))).toBe(false);
    expect(isSoldOutEverywhere(product([0, undefined]))).toBe(false);
    expect(isSoldOutEverywhere(product([5], [[0], [0, 0]]))).toBe(true);
    expect(isSoldOutEverywhere(product([5], [[0], [2]]))).toBe(false);
    // Nothing to look at is not "sold out".
    expect(isSoldOutEverywhere(product([]))).toBe(false);
    expect(isSoldOutEverywhere(product([5], [[], []]))).toBe(false);
  });
});

describe('relatedRows', () => {
  it('changes nothing for a product with stock', () => {
    const out = relatedRows({ 'after-details': [together], below: [similar, brand] }, false);
    expect(out['after-details']).toEqual([together]);
    expect(out.below).toEqual([similar, brand]);
  });

  it('hides "bought together" and moves "similar" up, titled in stock, when nothing is in stock', () => {
    const out = relatedRows({ 'after-details': [together], below: [brand, similar] }, true);
    expect(out['after-details']).toEqual([{ ...similar, titleKey: 'similar-in-stock' }]);
    expect(out.below).toEqual([brand]);
  });

  it('keeps an admin title and hides only the rows that ask to be hidden', () => {
    const own = view('own', { sourceKind: 'similar', title: 'Try these' });
    const hidden = { ...brand, hideWhenSoldOut: true as const };
    const out = relatedRows({ below: [hidden, own, view('other')] }, true);
    expect(out['after-details']).toEqual([own]);
    expect(out.below?.map((v) => v.id)).toEqual(['other']);
  });

  it('keeps one row in after-details: a row that was there goes to the top of below', () => {
    const seller = view('seller', { sourceKind: 'same-seller', titleKey: 'same-seller' });
    const out = relatedRows({ 'after-details': [seller], below: [similar] }, true);
    expect(out['after-details']?.map((v) => v.id)).toEqual(['similar']);
    expect(out.below?.map((v) => v.id)).toEqual(['seller']);
  });

  it('never moves a "similar" that is a fallback', () => {
    const fallback = { ...similar, fromFallback: true as const };
    const out = relatedRows({ below: [fallback] }, true);
    expect(out['after-details']).toBeUndefined();
    expect(out.below).toEqual([fallback]);
  });

  it('leaves no empty slot behind', () => {
    expect(relatedRows({ 'after-details': [together] }, true)).toEqual({});
  });

  it('shows a fourth row on desktop only and counts only rows a phone would draw', () => {
    const rows = [view('a'), view('b'), view('c'), view('d'), view('e', { devices: 'phone' })];
    const out = relatedRows({ 'after-details': [rows[0]!], below: rows.slice(1) }, false);
    expect(PHONE_RELATED_ROWS).toBe(3);
    expect(out['after-details']).toEqual([rows[0]]);
    expect(out.below?.map((v) => [v.id, v.devices])).toEqual([
      ['b', 'all'],
      ['c', 'all'],
      ['d', 'desktop'],
    ]);
    const withDesktopOnly = relatedRows(
      { below: [view('a', { devices: 'desktop' }), view('b'), view('c'), view('d')] },
      false,
    );
    expect(withDesktopOnly.below?.map((v) => v.devices)).toEqual(['desktop', 'all', 'all', 'all']);
  });
});
