import { describe, expect, it } from 'vitest';
import {
  initialTexts,
  isEdited,
  keyOfOutcome,
  previewId,
  previewLines,
  previewRefusalKey,
  stagedCounts,
  suggestionPlans,
  suggestionsOf,
  type ChangeSetViewBody,
} from './suggestions-logic.ts';

const view = (currency: string, patch: Partial<ChangeSetViewBody> = {}): ChangeSetViewBody => ({
  id: 'set',
  kind: 'price-list',
  state: 'live',
  createdAt: '2026-12-09T10:00:00Z',
  expiresAt: '2026-12-09T10:30:00Z',
  rows: [
    {
      rowNo: 1,
      target: { kind: 'offer-price', offerId: 'o1', variantId: 'v1' },
      before: { amount: '500', currency },
      after: { amount: '700', currency },
      baseVersion: 3,
      sourceLine: 2,
      used: false,
    },
    {
      rowNo: 2,
      target: { kind: 'offer-stock', offerId: 'o1', variantId: 'v1', sourceId: 's1' },
      before: { count: 4 },
      after: { count: 9 },
      baseVersion: 11,
      sourceLine: 2,
      used: false,
    },
    {
      rowNo: 3,
      target: { kind: 'offer-price', offerId: 'o2', variantId: 'v2' },
      before: null,
      after: { amount: '1200', currency },
      baseVersion: null,
      sourceLine: 5,
      used: true,
    },
    {
      rowNo: 4,
      target: { kind: 'draft-price', productId: 'p', variantId: 'v3' },
      before: null,
      after: { amount: '100', currency },
      baseVersion: null,
      sourceLine: 6,
      used: false,
    },
  ],
  ...patch,
});

describe('the suggestions of a change set', () => {
  it('stages the unused rows of Offers the seller has, never a draft row', () => {
    const items = suggestionsOf(view('AUD'));
    expect(items.map((item) => item.key)).toEqual(['price:o1:v1', 'stock:o1:v1:s1']);
    expect(items[1]).toMatchObject({ before: '4', after: '9', baseVersion: 11, line: 2 });
  });

  it.each([
    ['AUD', '7.00', '700'],
    // A Market whose currency has no minor unit (the synthetic fixture's kind).
    ['JPY', '700', '700'],
  ])('writes the field text in major units of %s', (currency, text, minor) => {
    const items = suggestionsOf(view(currency));
    expect(initialTexts(items, currency)['price:o1:v1']).toBe(text);
    expect(isEdited(items[0]!, text, currency)).toBe(false);
    const plans = suggestionPlans(items, initialTexts(items, currency), currency);
    expect(plans[0]?.writes[0]).toEqual({ kind: 'price', variantId: 'v1', amount: minor });
  });

  it('sends each kept value with the version it was read at, and nothing for a dropped one', () => {
    const items = suggestionsOf(view('AUD'));
    const texts = initialTexts(items, 'AUD');
    const [plan] = suggestionPlans(items, texts, 'AUD');
    expect(plan?.writes).toEqual([
      { kind: 'price', variantId: 'v1', amount: '700' },
      { kind: 'stock', variantId: 'v1', sourceId: 's1', onHand: 9 },
    ]);
    expect(plan?.rows[0]?.price?.seriesVersion).toBe(3);
    expect(plan?.rows[0]?.stock.s1?.version).toBe(11);
    expect(plan?.keys).toEqual(['price:o1:v1', 'stock:o1:v1:s1']);
    const kept = { 'price:o1:v1': texts['price:o1:v1'] ?? '' };
    expect(suggestionPlans(items, kept, 'AUD')[0]?.writes).toHaveLength(1);
  });

  it('sends nothing for a value set back to what the Offer has, and names a bad field', () => {
    const items = suggestionsOf(view('AUD'));
    expect(suggestionPlans(items, { 'price:o1:v1': '5', 'stock:o1:v1:s1': '4' }, 'AUD')).toEqual(
      [],
    );
    const [plan] = suggestionPlans(items, { 'price:o1:v1': 'abc', 'stock:o1:v1:s1': '-1' }, 'AUD');
    expect(plan?.invalid).toEqual(['price:o1:v1', 'stock:o1:v1:s1']);
    expect(plan !== undefined && keyOfOutcome(plan, 'price:o1:v1')).toBe('price:o1:v1');
  });

  it('counts suggestions kept as they are and the seller edits apart', () => {
    const items = suggestionsOf(view('AUD'));
    expect(stagedCounts(items, { 'price:o1:v1': '7', 'stock:o1:v1:s1': '10' }, 'AUD')).toEqual({
      suggested: 1,
      edited: 1,
    });
    expect(stagedCounts(items, {}, 'AUD')).toEqual({ suggested: 0, edited: 0 });
  });

  it('maps a save outcome back to the suggestion it answers', () => {
    const items = suggestionsOf(view('AUD'));
    const [plan] = suggestionPlans(items, initialTexts(items, 'AUD'), 'AUD');
    expect(plan && keyOfOutcome(plan, 'v1')).toBe('price:o1:v1');
    expect(plan && keyOfOutcome(plan, 'v1:s1')).toBe('stock:o1:v1:s1');
    expect(plan && keyOfOutcome(plan, 'other')).toBeNull();
  });

  it('asks a preview only for money fields not measured at that amount yet', () => {
    const items = suggestionsOf(view('AUD'));
    const texts = initialTexts(items, 'AUD');
    expect(previewLines(items, texts, 'AUD', new Set())).toEqual([
      { offerId: 'o1', variantId: 'v1', amount: '700' },
    ]);
    expect(previewLines(items, texts, 'AUD', new Set([previewId('price:o1:v1', '700')]))).toEqual(
      [],
    );
    expect(previewLines(items, { 'price:o1:v1': 'x' }, 'AUD', new Set())).toEqual([]);
    expect(previewRefusalKey('pricing.series-retired')).toBe('pricing-series-retired');
    expect(previewRefusalKey('pricing.currency-mismatch')).toBe('other');
  });
});
