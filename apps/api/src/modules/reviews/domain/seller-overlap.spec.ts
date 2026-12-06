import { Temporal } from '@mondapac/shared-kernel';
import { crossedArrivalLimit, fastDeliverySignals, overlapSignals } from './seller-overlap';

describe('overlap signals', () => {
  it('raises nothing for "no" and for "cannot say"', () => {
    expect(overlapSignals({ sameAddress: null, samePaymentFingerprint: null })).toEqual([]);
    expect(overlapSignals({ sameAddress: false, samePaymentFingerprint: false })).toEqual([]);
  });

  it('raises each signal alone', () => {
    expect(overlapSignals({ sameAddress: true, samePaymentFingerprint: false })).toEqual([
      'same-address-as-seller',
    ]);
    expect(overlapSignals({ sameAddress: null, samePaymentFingerprint: true })).toEqual([
      'same-payment-fingerprint',
    ]);
  });

  it('raises both in a fixed order', () => {
    expect(overlapSignals({ sameAddress: true, samePaymentFingerprint: true })).toEqual([
      'same-address-as-seller',
      'same-payment-fingerprint',
    ]);
  });
});

describe('fast delivery signal', () => {
  const paid = Temporal.Instant.from('2026-12-01T10:00:00Z');
  it('is raised for a delivery within five minutes of payment', () => {
    expect(fastDeliverySignals(paid, paid.add({ seconds: 120 }))).toEqual(['delivered-too-fast']);
  });
  it('is not raised for a normal time, an unknown payment time or a time before payment', () => {
    expect(fastDeliverySignals(paid, paid.add({ minutes: 5 }))).toEqual([]);
    expect(fastDeliverySignals(null, paid)).toEqual([]);
    expect(fastDeliverySignals(undefined, paid)).toEqual([]);
    expect(fastDeliverySignals(paid, paid.subtract({ seconds: 5 }))).toEqual([]);
  });
});

describe('arrival problem alert', () => {
  it('fires once when the share of "no" answers crosses 20% with at least ten answers', () => {
    const ok = { arrivedOkYes: 9, arrivedOkAnswered: 10 };
    const bad = { arrivedOkYes: 7, arrivedOkAnswered: 10 };
    expect(crossedArrivalLimit(ok, bad)).toBe(true);
    expect(crossedArrivalLimit(null, bad)).toBe(true);
    expect(crossedArrivalLimit(bad, { arrivedOkYes: 14, arrivedOkAnswered: 20 })).toBe(false);
    expect(crossedArrivalLimit(ok, ok)).toBe(false);
    expect(crossedArrivalLimit(ok, null)).toBe(false);
  });

  it('stays quiet under ten answers', () => {
    expect(crossedArrivalLimit(null, { arrivedOkYes: 0, arrivedOkAnswered: 9 })).toBe(false);
  });
});
