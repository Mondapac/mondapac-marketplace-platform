import { Temporal } from '@mondapac/shared-kernel';
import { paidGoodsOf, paidGoodsRefundsOf } from './paid-goods';

const AT = Temporal.Instant.from('2026-12-24T00:00:00Z');
const line = (
  lineAmount: bigint,
  discountAmount: bigint,
  taxInclusive: boolean,
  taxAmount: bigint | null,
) => ({ lineAmount, discountAmount, taxInclusive, taxAmount });

describe('paidGoodsOf', () => {
  it('takes a tax-inclusive price as paid, less the discount', () => {
    expect(paidGoodsOf([line(1100n, 110n, true, 90n)])).toBe(990n);
  });
  it('adds the tax to a price that excludes it', () => {
    expect(paidGoodsOf([line(1000n, 100n, false, 135n)])).toBe(1035n);
  });
  it('sums a GST-free line and a line whose discount covers it', () => {
    expect(paidGoodsOf([line(500n, 0n, true, 0n), line(700n, 700n, true, 0n)])).toBe(500n);
  });
  it('is unknown only when a missing tax would change it', () => {
    expect(paidGoodsOf([line(500n, 0n, true, null)])).toBe(500n);
    expect(paidGoodsOf([line(500n, 0n, false, null)])).toBeNull();
  });
});

describe('paidGoodsRefundsOf', () => {
  const refund = (state: 'pending' | 'succeeded' | 'failed', gross: bigint, shipping?: bigint) => ({
    state,
    gross,
    shipping: shipping === undefined ? null : { gross: shipping },
    reason: 'damaged' as const,
    lossReasonCode: null,
    requestedAt: AT,
  });
  it('keeps succeeded refunds of goods, without their delivery fee part', () => {
    expect(
      paidGoodsRefundsOf([
        refund('succeeded', 1500n, 500n),
        refund('succeeded', 500n, 500n),
        refund('pending', 900n),
        refund('failed', 900n),
      ]).map((r) => r.amount),
    ).toEqual([1000n]);
  });
});
