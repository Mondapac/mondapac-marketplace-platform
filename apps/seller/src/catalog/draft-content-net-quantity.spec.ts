import { describe, expect, it } from 'vitest';
import { singleVariantWith, variantRowsOf, variantsWith } from './draft-content.ts';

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
