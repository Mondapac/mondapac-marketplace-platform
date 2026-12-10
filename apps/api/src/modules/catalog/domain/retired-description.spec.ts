import { retiredDescriptionOffers } from './retired-description';

describe('retiredDescriptionOffers (core group plan, phase 3)', () => {
  const content = (old: unknown, texts: Record<string, unknown> = {}) => ({
    texts,
    attributeValues: { description: old, brand: 'Acme' },
  });
  const fields = ['brand', 'country-of-origin', 'manufacturer'];

  it('offers the old text to fill an empty product description, per locale', () => {
    expect(
      retiredDescriptionOffers(
        fields,
        content(
          { 'en-AU': 'Sweet dates', ja: '甘いデーツ' },
          { 'en-AU': { name: 'Dates', description: ' ' }, ja: { name: 'デーツ' } },
        ),
      ),
    ).toEqual([
      { locale: 'en-AU', text: 'Sweet dates', kind: 'fill' },
      { locale: 'ja', text: '甘いデーツ', kind: 'fill' },
    ]);
  });

  it('flags a different text beside a filled description, and is silent for the same text', () => {
    const both = content(
      { 'en-AU': 'Sweet dates', ja: '甘いデーツ' },
      {
        'en-AU': { name: 'Dates', description: 'Medjool dates from the valley.' },
        ja: { name: 'デーツ', description: ' 甘いデーツ ' },
      },
    );
    expect(retiredDescriptionOffers(fields, both)).toEqual([
      { locale: 'en-AU', text: 'Sweet dates', kind: 'differs' },
    ]);
  });

  it('offers nothing while the form still has the field, or with no usable old value', () => {
    const old = content({ 'en-AU': 'Sweet dates' });
    expect(retiredDescriptionOffers([...fields, 'description'], old)).toEqual([]);
    expect(retiredDescriptionOffers(fields, content('plain string'))).toEqual([]);
    expect(retiredDescriptionOffers(fields, content({ 'en-AU': '  ', ja: 4 }))).toEqual([]);
    expect(retiredDescriptionOffers(fields, { attributeValues: {} })).toEqual([]);
    expect(retiredDescriptionOffers(fields, null)).toEqual([]);
  });
});
