import { describe, expect, it } from 'vitest';
import { contentFrom, singleVariantWith, variantRowsOf, variantsWith } from './draft-content.ts';

const parts = {
  categoryIds: [] as string[],
  taxCategoryCode: '',
  taxReason: '',
  attributeValues: {},
  variants: null,
};

describe('contentFrom variantAxes', () => {
  it('writes the axes of a configurable product', () => {
    expect(contentFrom({}, { ...parts, variantAxes: ['size'] })['variantAxes']).toEqual(['size']);
  });

  it('keeps an empty list, because an absent key means every candidate to the server', () => {
    const next = contentFrom({ variantAxes: ['size'] }, { ...parts, variantAxes: [] });
    expect(next['variantAxes']).toEqual([]);
  });

  it('leaves the stored axes alone for null and undefined', () => {
    expect(
      contentFrom({ variantAxes: ['a'] }, { ...parts, variantAxes: null })['variantAxes'],
    ).toEqual(['a']);
    expect(contentFrom({ variantAxes: ['a'] }, parts)['variantAxes']).toEqual(['a']);
    expect('variantAxes' in contentFrom({}, parts)).toBe(false);
  });
});

describe('variant fields in the saved draft', () => {
  it('reads and writes a variant barcode, shipping size and photo picks without losing them', () => {
    const content = {
      variants: [
        {
          variantId: 'v1',
          gtin: '4006381333931',
          shippingWeightGrams: 250,
          shippingLengthMm: 100,
          shippingWidthMm: 80,
          shippingHeightMm: 20,
          imageIds: ['i1', 'i2'],
        },
      ],
    };
    const rows = variantRowsOf(content, [{ variantId: 'v1', state: 'published' }]);
    expect(rows[0]).toMatchObject({
      gtin: '4006381333931',
      weightGrams: '250',
      imageIds: ['i1', 'i2'],
    });
    expect(variantsWith(rows)).toEqual([{ ...content.variants[0] }]);
  });
});

describe('net quantity in the saved draft (core group phase 2)', () => {
  it('reads and writes the net quantity of a variant row', () => {
    const content = { variants: [{ variantId: 'v1', netQuantity: { amount: 1.5, unit: 'l' } }] };
    const rows = variantRowsOf(content, [{ variantId: 'v1', state: 'published' }]);
    expect(rows[0]).toMatchObject({ netAmount: '1.5', netUnit: 'l' });
    expect(variantsWith(rows)).toEqual([
      { variantId: 'v1', netQuantity: { amount: 1.5, unit: 'l' } },
    ]);
    expect(variantsWith([{ ...rows[0]!, netAmount: '', netUnit: '' }])).toEqual([
      { variantId: 'v1' },
    ]);
  });

  it('sets the one variant of a product without variants, keeping its other fields', () => {
    const content = { texts: {}, variants: [{ variantId: 'v1', gtin: '96385074' }] };
    expect(singleVariantWith(content, 'v1', { amount: 500, unit: 'g' })).toEqual({
      texts: {},
      variants: [{ variantId: 'v1', gtin: '96385074', netQuantity: { amount: 500, unit: 'g' } }],
    });
    expect(singleVariantWith(content, 'v1', null)).toEqual(content);
    // The input is not changed.
    expect(content.variants[0]).toEqual({ variantId: 'v1', gtin: '96385074' });
  });

  it('adds an entry when the draft has none, and leaves a draft without variants alone when empty', () => {
    expect(singleVariantWith({}, 'v1', { amount: 6, unit: 'each' })).toEqual({
      variants: [{ variantId: 'v1', netQuantity: { amount: 6, unit: 'each' } }],
    });
    expect(singleVariantWith({ texts: {} }, 'v1', null)).toEqual({ texts: {} });
  });
});
