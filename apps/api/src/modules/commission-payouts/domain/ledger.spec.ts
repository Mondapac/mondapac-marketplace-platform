import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  isCredit,
  LEDGER_KINDS,
  netBySellerOrder,
  ORIGINAL_KINDS,
  totalsOf,
  type LedgerEntry,
  type LedgerKind,
} from './ledger';

// The totals of the seller ledger with the tax on the commission (ADR-0073 decision 7), for both
// Market fixtures: the tax is a debit on top of the commission, a refund gives its share back, and
// a ledger without such rows comes to exactly what it did.

const OLD = {
  sale: 10_000n,
  shipping: 800n,
  commission: 1_500n,
  'refund-sale': 2_000n,
  'refund-shipping': 300n,
  'refund-commission': 300n,
  'dispute-debit': 400n,
  'dispute-reinstate': 100n,
  'cashback-seller': 70n,
  'refund-cashback-seller': 30n,
} as const;
/** What a seller pays for its extra points, and half of it given back (ADR-0076). */
const POINTS = {
  'seller-points': 80n,
  'seller-points-tax': 8n,
  'refund-seller-points': 40n,
  'refund-seller-points-tax': 4n,
} as const;
const OLD_BALANCE = 10_000n + 800n - 1_500n - 2_000n - 300n + 300n - 400n + 100n - 70n + 30n;

describe('ledger totals', () => {
  it('stay the same without a tax row', () => {
    expect(totalsOf(OLD)).toEqual({
      sales: 10_000n,
      shipping: 800n,
      commission: 1_500n,
      refundedSales: 2_000n,
      refundedShipping: 300n,
      refundedCommission: 300n,
      disputeDebits: 400n,
      disputeReinstated: 100n,
      sellerCashback: 40n,
      commissionTax: 0n,
      refundedCommissionTax: 0n,
      sellerPoints: 0n,
      sellerPointsTax: 0n,
      balance: OLD_BALANCE,
    });
  });

  it('take the tax on the commission off the balance and give a refund back, commission apart', () => {
    const totals = totalsOf({ ...OLD, 'commission-tax': 150n, 'refund-commission-tax': 30n });
    expect(totals).toMatchObject({
      commission: 1_500n,
      refundedCommission: 300n,
      commissionTax: 150n,
      refundedCommissionTax: 30n,
      balance: OLD_BALANCE - 150n + 30n,
    });
  });

  it('take what the seller pays for its points off, less what a refund gave back', () => {
    expect(totalsOf({ ...OLD, ...POINTS })).toMatchObject({
      sellerPoints: 40n,
      sellerPointsTax: 4n,
      balance: OLD_BALANCE - 44n,
    });
  });

  it('charge $16.50 on $100 of sales: $15 and $1.50 on top (decision 7)', () => {
    expect(totalsOf({ sale: 10_000n, commission: 1_500n, 'commission-tax': 150n }).balance).toBe(
      8_350n,
    );
  });

  it('agree with the credit and debit side of every kind', () => {
    for (const kind of LEDGER_KINDS) {
      expect(totalsOf({ [kind]: 7n }).balance).toBe(isCredit(kind) ? 7n : -7n);
    }
    expect(isCredit('commission-tax')).toBe(false);
    expect(isCredit('refund-commission-tax')).toBe(true);
    expect(ORIGINAL_KINDS).toContain('commission-tax');
    expect(ORIGINAL_KINDS).not.toContain('refund-commission-tax');
  });

  it.each([
    ['AU', 'AUD'],
    ['ZZ', 'JPY'],
  ])('are what each seller order is worth in market %s', (_market, currency) => {
    const at = Temporal.Instant.from('2026-10-14T10:00:00Z');
    const seller = 's' as Id<'Seller'>;
    const row = (kind: LedgerKind, amount: bigint): LedgerEntry => ({
      id: kind as unknown as Id<'LedgerEntry'>,
      sellerId: seller,
      orderId: 'o' as Id<'Order'>,
      sellerOrderId: 'so' as Id<'SellerOrder'>,
      orderLineId: null,
      kind,
      amount: money(amount, currency),
      rateBps: null,
      baseAmount: null,
      sourceId: null,
      occurredAt: at,
      recordedAt: at,
    });
    const sums = { ...OLD, ...POINTS, 'commission-tax': 150n, 'refund-commission-tax': 30n };
    const rows = LEDGER_KINDS.map((kind) => row(kind, sums[kind]));
    expect(netBySellerOrder(rows, seller, currency)).toEqual([
      { sellerOrderId: 'so', net: totalsOf(sums).balance },
    ]);
  });
});
