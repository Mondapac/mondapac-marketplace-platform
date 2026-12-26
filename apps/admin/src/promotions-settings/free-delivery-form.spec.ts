import { describe, expect, it } from 'vitest';
import { amountRange, freeDeliveryChanges, freeDeliveryDraftOf } from './free-delivery-form.ts';
import type { FreeDeliveryView } from './types.ts';

const saved: FreeDeliveryView = {
  currency: 'AUD',
  version: 4,
  enabled: false,
  waitingFor: 'tax-ruling',
  mode: 'WHOLE_CART',
  defaultMinor: '9900',
  sellerDefaultMinor: '5000',
  zones: [
    { zoneCode: 'logan', thresholdMinor: '6000' },
    { zoneCode: 'cairns', thresholdMinor: '12000' },
  ],
  sellers: [{ sellerId: 'a', thresholdMinor: '3000' }],
  areas: [],
};
const draft = freeDeliveryDraftOf(saved);

describe('the free-delivery change set', () => {
  it('has nothing to save for an untouched draft, or the same amount typed another way', () => {
    expect(draft.defaultAmount).toBe('99.00');
    const nothing = { changed: [], invalid: [], count: 0, body: null };
    expect(freeDeliveryChanges(saved, draft)).toEqual(nothing);
    expect(freeDeliveryChanges(saved, { ...draft, defaultAmount: ' 99 ' })).toEqual(nothing);
  });

  it('sends only what changed, for the version seen, and counts every area', () => {
    const result = freeDeliveryChanges(saved, {
      ...draft,
      enabled: true,
      defaultAmount: '89.50',
      areas: [
        { key: 'logan', minor: '6500' },
        { key: 'ipswich', minor: '7000' },
      ],
    });
    expect(result.changed).toEqual(['enabled', 'defaultAmount', 'areas']);
    expect(result.count).toBe(5);
    expect(result.body).toEqual({
      expectedVersion: 4,
      enabled: true,
      defaultMinor: '8950',
      zones: [
        { zoneCode: 'logan', thresholdMinor: '6500' },
        { zoneCode: 'ipswich', thresholdMinor: '7000' },
        { zoneCode: 'cairns', thresholdMinor: null },
      ],
    });
  });

  it('saves the edits of both ways, and skips a default half typed in the hidden one', () => {
    const both = {
      ...draft,
      mode: 'PER_SELLER' as const,
      defaultAmount: '89',
      sellerDefault: '45.5',
      sellers: [{ key: 'b', minor: '2500' }],
    };
    expect(freeDeliveryChanges(saved, both)).toEqual({
      changed: ['mode', 'defaultAmount', 'sellerDefault', 'sellers'],
      invalid: [],
      count: 5,
      body: {
        expectedVersion: 4,
        mode: 'PER_SELLER',
        defaultMinor: '8900',
        sellerDefaultMinor: '4550',
        sellers: [
          { sellerId: 'b', thresholdMinor: '2500' },
          { sellerId: 'a', thresholdMinor: null },
        ],
      },
    });
    expect(freeDeliveryChanges(saved, { ...both, defaultAmount: 'x' })).toMatchObject({
      changed: ['mode', 'sellerDefault', 'sellers'],
      invalid: [],
    });
    expect(freeDeliveryChanges(saved, { ...both, sellerDefault: 'x' })).toMatchObject({
      invalid: ['sellerDefault'],
      body: null,
    });
  });

  it('refuses zero, a word and a currency it does not know', () => {
    for (const defaultAmount of ['0', 'abc', '', '-5', '9.999']) {
      expect(freeDeliveryChanges(saved, { ...draft, defaultAmount }).invalid).toEqual([
        'defaultAmount',
      ]);
    }
    expect(
      freeDeliveryChanges({ ...saved, currency: '' }, { ...draft, defaultAmount: '5' }).invalid,
    ).toEqual(['defaultAmount']);
  });

  it('scales by the currency', () => {
    const yen = { ...saved, currency: 'JPY' };
    expect(freeDeliveryDraftOf(yen).defaultAmount).toBe('9900');
    expect(
      freeDeliveryChanges(yen, { ...freeDeliveryDraftOf(yen), defaultAmount: '8000' }).body,
    ).toMatchObject({ defaultMinor: '8000' });
  });

  it('gives the smallest and the largest amount by value, not by text', () => {
    expect(amountRange([])).toBeNull();
    expect(amountRange(draft.areas)).toEqual({ from: '6000', to: '12000' });
  });
});
