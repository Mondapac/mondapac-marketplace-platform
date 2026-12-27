import { Temporal } from '@mondapac/shared-kernel';
import type { OrderState, SellerOrder } from '../domain/order';
import { reportAmount, sellerOrderReportFacts, shippedOnTimeOf } from './report-facts';

const PAID = Temporal.Instant.from('2026-11-22T00:00:00Z');
const promise = {
  acceptedAt: PAID,
  deliveryMethod: 'instant' as const,
  deliveryWindow: null,
  readyPrepMinutes: 60,
  readyAt: null,
  shippedAt: null,
};

describe('reportAmount', () => {
  it('keeps an inclusive price, adds the tax to an exclusive one, and counts an unknown tax as 0', () => {
    expect(reportAmount(1100n, 100n, true)).toEqual({ amount: 1100n, tax: 100n });
    expect(reportAmount(1000n, 150n, false)).toEqual({ amount: 1150n, tax: 150n });
    expect(reportAmount(500n, null, null)).toEqual({ amount: 500n, tax: 0n });
  });
});

describe("Mondapac's own tax on a seller order", () => {
  const factOf = (part: Partial<SellerOrder>, platformRegistered: boolean | null) => {
    const sellerOrder = {
      ...promise,
      shipping: 1100n,
      shippingDiscount: 0n,
      shippingTax: 100n,
      shippingTaxInclusive: true,
      sellerRegistered: null,
      ...part,
    } as SellerOrder;
    const order = {
      status: 'pending-payment',
      total: { amount: 0n, currency: 'AUD' },
      lines: [],
      sellerOrders: [sellerOrder],
      platformRegistered,
    } as unknown as OrderState;
    return sellerOrderReportFacts(order, sellerOrder, PAID);
  };

  it.each([
    ['a saved tax', { shippingTax: 100n }, true, 100n],
    ['a saved tax of 0', { shippingTax: 0n }, true, 0n],
    ['no saved tax', { shippingTax: null, shippingTaxInclusive: null }, false, 0n],
    [
      'no saved tax on a delivery that cost nothing',
      { shippingTax: null, shippingTaxInclusive: null, shippingDiscount: 1100n },
      true,
      0n,
    ],
  ])('tells %s', (_name, part, recorded, tax) => {
    const fact = factOf(part, null);
    expect(fact.shippingTaxRecorded).toBe(recorded);
    expect(fact.shipping.tax).toBe(tax);
  });

  it('hands over the registration frozen on the order, unknown as unknown', () => {
    expect([true, false, null].map((own) => factOf({}, own).platformRegistered)).toEqual([
      true,
      false,
      null,
    ]);
  });
});

describe('shippedOnTimeOf', () => {
  const at = (minutes: number) => PAID.add({ minutes });

  it('is on time when handed over by the ready-by promise, ready before shipped', () => {
    expect(shippedOnTimeOf({ ...promise, readyAt: at(60) }, at(500))).toBe(true);
    expect(shippedOnTimeOf({ ...promise, readyAt: at(61), shippedAt: at(10) }, at(500))).toBe(
      false,
    );
    expect(shippedOnTimeOf({ ...promise, shippedAt: at(30) }, at(500))).toBe(true);
  });

  it('is unknown within the promise unshipped, and late once it passed', () => {
    expect(shippedOnTimeOf(promise, at(30))).toBeNull();
    expect(shippedOnTimeOf(promise, at(61))).toBe(false);
  });

  it('is unknown without a promise', () => {
    expect(shippedOnTimeOf({ ...promise, readyPrepMinutes: null }, at(500))).toBeNull();
    // Still waiting for its seller: never late for preparation (its deadline is phase 2's).
    expect(shippedOnTimeOf({ ...promise, acceptedAt: null }, at(500))).toBeNull();
  });

  it('counts the promise from the acceptance, not the payment (seller accept flow)', () => {
    const late = { ...promise, acceptedAt: at(20) };
    // Ready 70 minutes after payment, 50 after the acceptance: on time.
    expect(shippedOnTimeOf({ ...late, readyAt: at(70) }, at(500))).toBe(true);
    expect(shippedOnTimeOf({ ...late, readyAt: at(81) }, at(500))).toBe(false);
    // Unshipped 70 minutes after payment: the promise (80) has not passed yet.
    expect(shippedOnTimeOf(late, at(70))).toBeNull();
    expect(shippedOnTimeOf(late, at(81))).toBe(false);
  });
});
