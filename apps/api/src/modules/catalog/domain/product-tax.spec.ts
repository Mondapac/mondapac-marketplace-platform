import {
  acceptanceStands,
  countingAcceptance,
  productTaxCheck,
  revisionTaxReason,
  taxDiffers,
  taxReasonOf,
} from './product-tax';

// The tax category of a product against its category's (ADR-0073 decision 8): when a reason is
// asked for, when it is dropped, and what a reason may look like. Codes come from the caller.

describe('taxReasonOf', () => {
  it('tidies spaces and takes a blank text as no reason', () => {
    expect(taxReasonOf('  Sold \n as  a treat. ')).toEqual({
      ok: true,
      reason: 'Sold as a treat.',
    });
    for (const raw of [undefined, null, '', ' \n ']) {
      expect(taxReasonOf(raw)).toEqual({ ok: true, reason: null });
    }
  });
  it('counts characters, not code units, between 10 and 500', () => {
    expect(taxReasonOf('😀'.repeat(9)).ok).toBe(false);
    expect(taxReasonOf('😀'.repeat(10)).ok).toBe(true);
    expect(taxReasonOf('x'.repeat(500)).ok).toBe(true);
    expect(taxReasonOf('x'.repeat(501)).ok).toBe(false);
  });
  it('refuses a character nobody sees, but keeps the joiners of Persian and Arabic', () => {
    expect(taxReasonOf('Sold as a treat.\u202e').ok).toBe(false);
    expect(taxReasonOf('Sold as a\u0000 treat.').ok).toBe(false);
    expect(taxReasonOf('Sold as a treat \ud800').ok).toBe(false);
    expect(taxReasonOf('می\u200cشود خورد').ok).toBe(true);
    expect(taxReasonOf(5).ok).toBe(false);
  });
  it('refuses a reason that only looks long: joiners, fillers and blanks do not count', () => {
    for (const blank of ['\u200c', '\u3164', '\u2800', '\ufe0f']) {
      expect(taxReasonOf(blank.repeat(12)).ok).toBe(false);
      expect(taxReasonOf(`${blank} `.repeat(12)).ok).toBe(false);
      expect(taxReasonOf(`short${blank.repeat(12)}`).ok).toBe(false);
    }
  });
});

describe.each([
  ['AU', ['taxable', 'gst_free']],
  ['ZZ', ['standard', 'zero', 'reduced']],
] as const)('revisionTaxReason in market %s', (_market, codes) => {
  const content = { taxCategoryCode: codes[0], categoryIds: ['main', 'second'] };
  const other = codes[codes.length - 1]!;
  const ask = (input: Partial<Parameters<typeof revisionTaxReason>[0]> = {}) =>
    revisionTaxReason({
      content,
      published: null,
      categoryDefault: other,
      rawReason: undefined,
      ...input,
    });

  it('differs only from a value the category gives', () => {
    expect(taxDiffers(codes[0], other)).toBe(true);
    expect(taxDiffers(codes[0], codes[0])).toBe(false);
    expect(taxDiffers(codes[0], null)).toBe(false);
  });
  it('asks a new product for a reason, and keeps the one given', () => {
    expect(ask()).toEqual({ ok: false, code: 'required' });
    expect(ask({ rawReason: 'short' })).toEqual({ ok: false, code: 'invalid' });
    expect(ask({ rawReason: 'Sold as a treat.' })).toEqual({
      ok: true,
      reason: 'Sold as a treat.',
    });
  });
  it('drops the reason of a product that does not differ, whatever it holds', () => {
    expect(ask({ categoryDefault: codes[0], rawReason: 'short' })).toEqual({
      ok: true,
      reason: null,
    });
    expect(ask({ categoryDefault: null })).toEqual({ ok: true, reason: null });
  });
  it('does not ask a published product again until its tax or main category changes', () => {
    expect(ask({ published: content })).toEqual({ ok: true, reason: null });
    expect(ask({ published: { ...content, categoryIds: ['main'] } }).ok).toBe(true);
    expect(ask({ published: { ...content, categoryIds: ['second', 'main'] } }).ok).toBe(false);
    expect(ask({ published: { ...content, taxCategoryCode: other } }).ok).toBe(false);
  });
});

describe.each([
  ['AU', ['taxable', 'gst_free']],
  ['ZZ', ['standard', 'zero', 'reduced']],
] as const)('an accepted difference in market %s', (_code, codes) => {
  const own = codes[0];
  const given = codes[1];
  const third = codes[2] ?? 'another';
  const accepted = { taxCategoryCode: own, categoryTaxCode: given };

  it('covers exactly the pair that was judged', () => {
    expect(productTaxCheck(own, given, accepted)).toBe('accepted');
    expect(productTaxCheck(own, given, null)).toBe('differs');
    // Another tax of the product, or another value of the category, is a new difference.
    expect(productTaxCheck(third, given, accepted)).toBe('differs');
    expect(productTaxCheck(own, third, accepted)).toBe('differs');
    expect(productTaxCheck(given, own, accepted)).toBe('differs');
  });
  it('does not count for a tax category the Market no longer offers', () => {
    expect(countingAcceptance(accepted, codes)).toBe(accepted);
    expect(countingAcceptance(accepted, [given])).toBeNull();
    expect(countingAcceptance(null, codes)).toBeNull();
  });
  it('says nothing where there is no difference', () => {
    expect(productTaxCheck(given, given, accepted)).toBe('same');
    expect(productTaxCheck(own, null, accepted)).toBe('not-set');
  });
  it('spares the reviewer only a version that keeps the published tax and main category', () => {
    const base = {
      content: { taxCategoryCode: own, categoryIds: ['c1', 'c2'] },
      published: { taxCategoryCode: own, categoryId: 'c1' },
      accepted,
      categoryDefault: given,
      nameChanged: false,
    };
    expect(acceptanceStands(base)).toBe(true);
    // Another name may be another thing.
    expect(acceptanceStands({ ...base, nameChanged: true })).toBe(false);
    expect(acceptanceStands({ ...base, published: null })).toBe(false);
    expect(acceptanceStands({ ...base, accepted: null })).toBe(false);
    expect(acceptanceStands({ ...base, categoryDefault: third })).toBe(false);
    expect(acceptanceStands({ ...base, published: { ...base.published, categoryId: 'c2' } })).toBe(
      false,
    );
    expect(
      acceptanceStands({ ...base, published: { taxCategoryCode: given, categoryId: 'c1' } }),
    ).toBe(false);
  });
});
