import type { Id } from '@mondapac/shared-kernel';
import {
  taxCodeWords,
  taxCorrectionSubject,
  taxCorrectionText,
  type TaxCorrectionLine,
} from './product-tax-correction';

const line = (n: number, change: Partial<TaxCorrectionLine> = {}): TaxCorrectionLine => ({
  productId: `p-${n}` as Id<'Product'>,
  sellerId: `s-${n}` as Id<'Seller'>,
  fromRevisionId: `r-${n}` as Id<'ProductRevision'>,
  fromTaxCode: 'zz_zero',
  toTaxCode: 'zz_standard',
  categoryTaxCode: null,
  ...change,
});

describe('product tax correction', () => {
  it('gives one text per content, in any order of the lines', () => {
    const text = taxCorrectionText('Why', [line(1), line(2)]);
    expect(taxCorrectionText('Why', [line(2), line(1)])).toBe(text);
    const others = [
      taxCorrectionText('Why not', [line(1), line(2)]),
      taxCorrectionText('Why', [line(1)]),
      ...(
        [
          { sellerId: 'x' as Id<'Seller'> },
          { fromRevisionId: 'x' as Id<'ProductRevision'> },
          { fromTaxCode: 'x' },
          { toTaxCode: 'x' },
          { categoryTaxCode: 'zz_standard' },
        ] satisfies Partial<TaxCorrectionLine>[]
      ).map((change) => taxCorrectionText('Why', [line(1, change), line(2)])),
    ];
    expect(new Set([text, ...others]).size).toBe(others.length + 1);
  });

  it('binds the code to the batch, its version and its digest', () => {
    expect(taxCorrectionSubject({ id: 'a', version: 1, digest: 'd' })).toBe('a:1:d');
  });

  it.each([
    ['taxable', 'Taxable'],
    ['gst_free', 'GST free'],
    ['zz_standard', 'Zz standard'],
    ['vat-reduced', 'VAT reduced'],
  ])('says %s as "%s"', (code, words) => {
    expect(taxCodeWords(code)).toBe(words);
  });
});
