import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  cashbackOf,
  checkPlatformCredit,
  feesOf,
  lostDisputesOf,
  orderGoodsOf,
  orderNetRevenueOf,
  type DisputeLedgerRow,
  type OrderCashback,
  type OrderDelivery,
  type OrderDispute,
  type OrderFees,
  type OrderGoodsSource,
  type OrderNetRevenue,
  type OrderNetRevenueInput,
  type PlatformCredit,
} from './order-net-revenue';
import { feeChargeOf } from '../../../../test/support/fee-charge';

// The rule of an order's net revenue (net revenue, PR 2.1), and the cash identity that proves it:
// what the buyer paid, less what went back to them, less the sellers' share, less the courier, less
// the fees, less the credit given, less what a bank took, less the tax collected on top of the
// prices, is the sum of the seven parts to the last minor unit.
//
// The `Shop` below books one order the way the owning modules do and keeps the cash on the side; it
// never uses the rule. It holds the two Markets' bases: AU has the tax inside the price, ZZ on top.
//
// A case for later: a referral reward or an admin's credit that the buyer SPENDS on an order
// (marketing 3.1, condition R13). Paying with store credit is a way to pay, like a card: the buyer's
// money of that order is card plus credit, so the order's parts do not change, and the credit itself
// was counted once, on the day it was given (`platform_credits`). If a later change made the spent
// credit a discount paid by the platform, it would be counted twice; that PR adds its case here.

const orderId = 'order-1' as Id<'Order'>;
const AT = Temporal.Instant.from('2032-05-10T02:00:00Z');
const known = (amount: bigint) => ({ state: 'known' as const, amount });
const open = (state: string) => ({ state, amount: null });

const floorShare = (total: bigint, part: bigint, of: bigint) => (total * part) / of;
const nearestShare = (total: bigint, part: bigint, of: bigint) =>
  (2n * total * part + of) / (2n * of);
const shareOf = (amount: bigint, bps: bigint) => nearestShare(amount, bps, 10_000n);

interface LineInput {
  /** The price of all units as set, before discounts. */
  readonly price: bigint;
  readonly quantity?: bigint;
  readonly platformDiscount?: bigint;
  readonly sellerDiscount?: bigint;
  readonly part?: number;
}

class Shop {
  readonly currency: string;
  /** Cash of the platform, by who it came from or went to. */
  readonly cash = {
    buyer: 0n,
    refunds: 0n,
    sellers: 0n,
    courier: 0n,
    fees: 0n,
    credits: 0n,
    bank: 0n,
    taxOnTop: 0n,
  };
  private readonly lines: {
    id: Id<'OrderLine'>;
    part: number;
    quantity: bigint;
    returned: bigint;
    goods: { amount: bigint; tax: bigint };
    given: { amount: bigint; tax: bigint };
    sale: bigint;
    saleBack: bigint;
    commission: bigint;
    commissionBack: bigint;
    platformDiscount: bigint;
  }[];
  private readonly refunds: OrderGoodsSource['refunds'][number][] = [];
  private readonly refundSales: OrderGoodsSource['refundSales'][number][] = [];
  private readonly deliveries: OrderDelivery[] = [];
  readonly charges: OrderFees['charges'][number][] = [];
  readonly cashback: OrderCashback[] = [];
  readonly disputes: OrderDispute[] = [];
  readonly decisions: DisputeLedgerRow[] = [];

  constructor(
    readonly taxInclusive: boolean,
    lines: readonly LineInput[],
    private readonly taxBps = taxInclusive ? 1000n : 800n,
  ) {
    this.currency = taxInclusive ? 'AUD' : 'JPY';
    this.lines = lines.map((line, index) => {
      const platformDiscount = line.platformDiscount ?? 0n;
      const sale = line.price - (line.sellerDiscount ?? 0n);
      const charged = sale - platformDiscount;
      const taxIn = (amount: bigint) =>
        taxInclusive
          ? nearestShare(amount, this.taxBps, 10_000n + this.taxBps)
          : shareOf(amount, this.taxBps);
      // The seller's sale is taxed: what the platform paid of the discount is part of it.
      const tax = taxIn(sale);
      const goods = { amount: taxInclusive ? charged : charged + tax, tax };
      const commission = shareOf(taxInclusive ? sale - taxIn(sale) : sale, 1500n);
      this.cash.buyer += goods.amount;
      if (!taxInclusive) this.cash.taxOnTop += tax;
      this.cash.sellers += sale - commission;
      return {
        id: `line-${String(index + 1)}` as Id<'OrderLine'>,
        part: line.part ?? 0,
        quantity: line.quantity ?? 1n,
        returned: 0n,
        goods,
        given: { amount: 0n, tax: 0n },
        sale,
        saleBack: 0n,
        commission,
        commissionBack: 0n,
        platformDiscount,
      };
    });
  }

  deliver(paid: bigint, courier: bigint, over: Partial<OrderDelivery> = {}): this {
    this.cash.buyer += paid;
    this.cash.courier += courier;
    this.deliveries.push({
      status: 'confirmed',
      buyerPaid: paid,
      fees: 0n,
      creditedByMistake: 0n,
      result: paid - courier,
      ...over,
    });
    return this;
  }

  fee(amount: bigint): this {
    this.cash.fees += amount;
    this.charges.push(feeChargeOf(amount, this.currency));
    return this;
  }

  credit(amount: bigint, clawedBack = 0n): this {
    this.cash.credits += amount - clawedBack;
    this.cashback.push({
      funding: 'PLATFORM',
      state: 'granted',
      amount,
      clawedBack,
      currency: this.currency,
    });
    return this;
  }

  /**
   * Gives units of a line back. Ordering spreads what the buyer paid, on the price as set, rounding
   * the total so far down (its `netGoodsOf`); a tax on top is then worked out on that part. The
   * ledger rounds the total so far to the nearest (its `reversedAmount`).
   */
  refund(lossBearer: 'seller' | 'platform', units: bigint, index = 0): this {
    const line = this.lines[index] as Shop['lines'][number];
    const refundId = `refund-${String(this.refunds.length + 1)}` as Id<'Refund'>;
    const before = line.returned;
    line.returned += units;
    const onTop = (tax: bigint) => (this.taxInclusive ? 0n : tax);
    const tax = nearestShare(line.goods.tax, line.returned, line.quantity);
    const net = line.goods.amount - onTop(line.goods.tax);
    const total = { amount: floorShare(net, line.returned, line.quantity) + onTop(tax), tax };
    const goods = { amount: total.amount - line.given.amount, tax: total.tax - line.given.tax };
    line.given = total;
    this.cash.refunds += goods.amount;
    if (!this.taxInclusive) this.cash.taxOnTop -= goods.tax;
    this.refunds.push({
      refundId,
      lossBearer,
      ledgerRecorded: true,
      lines: [{ orderLineId: line.id, goods }],
    });
    if (lossBearer === 'seller') {
      const slice = (all: bigint) =>
        nearestShare(all, line.returned, line.quantity) - nearestShare(all, before, line.quantity);
      const amount = slice(line.sale);
      const commission = slice(line.commission);
      line.saleBack += amount;
      line.commissionBack += commission;
      this.cash.sellers -= amount - commission;
      this.refundSales.push({ refundId, orderLineId: line.id, amount });
    }
    return this;
  }

  dispute(
    amount: bigint,
    over: Partial<OrderDispute> & { repaid?: bigint; givenBack?: bigint } = {},
  ): this {
    const { repaid = 0n, givenBack = 0n, ...rest } = over;
    const dispute: OrderDispute = {
      disputeId: `dispute-${String(this.disputes.length + 1)}`,
      amount,
      currency: this.currency,
      fundsWithdrawn: true,
      fundsReinstated: false,
      outcome: 'lost',
      ofOrderPayment: true,
      ...rest,
    };
    this.disputes.push(dispute);
    if (dispute.fundsWithdrawn && !dispute.fundsReinstated) this.cash.bank += amount;
    this.cash.sellers -= repaid - givenBack;
    const { disputeId } = dispute;
    if (repaid > 0n) this.decisions.push({ disputeId, kind: 'repaid', amount: repaid });
    if (givenBack > 0n) this.decisions.push({ disputeId, kind: 'given-back', amount: givenBack });
    return this;
  }

  get commission(): bigint {
    return this.lines.reduce((sum, line) => sum + line.commission - line.commissionBack, 0n);
  }

  source(over: Partial<OrderGoodsSource> = {}): OrderGoodsSource {
    const parts = [...new Set(this.lines.map((line) => line.part))];
    return {
      orderId,
      currency: this.currency,
      paidAt: AT,
      sellerOrders: parts.map((part, index) => ({
        sellerOrderId: `part-${String(part)}` as Id<'SellerOrder'>,
        ledgerState: 'recorded',
        courier: index < this.deliveries.length,
        lines: this.lines
          .filter((line) => line.part === part)
          .map((line) => ({
            orderLineId: line.id,
            goods: line.goods,
            taxInclusive: this.taxInclusive,
            platformDiscount: line.platformDiscount,
          })),
      })),
      refunds: this.refunds,
      refundSales: this.refundSales,
      ledgerCommission: this.commission,
      ...over,
    };
  }

  input(over: Partial<OrderNetRevenueInput> = {}): OrderNetRevenueInput {
    return {
      goods: orderGoodsOf(this.source()),
      cashback: cashbackOf(this.cashback, this.currency),
      fees: feesOf({ state: 'read', charges: this.charges }, this.currency),
      lostDisputes: lostDisputesOf(this.disputes, this.decisions, 'read', this.currency),
      deliveries: this.deliveries,
      recordedCommission: this.commission,
      ...over,
    };
  }

  figure(over: Partial<OrderNetRevenueInput> = {}): OrderNetRevenue {
    return orderNetRevenueOf(this.input(over));
  }

  /** What is left of the money, from the cash alone. */
  get left(): bigint {
    const { buyer, ...out } = this.cash;
    return Object.values(out).reduce((rest, amount) => rest - amount, buyer);
  }
}

const expectCash = (shop: Shop): OrderNetRevenue => {
  const figure = shop.figure();
  expect(figure.status).toBe('counted');
  expect(figure.net).toBe(shop.left);
  return figure;
};

/** The design's worked order: goods 80.00 with GST, 5.00 of it paid by the platform, delivery 12. */
const worked = () =>
  new Shop(true, [{ price: 8000n, platformDiscount: 500n }]).deliver(1200n, 1100n).fee(174n);

describe('the four worked cases', () => {
  it('a plain order: 5.17', () => {
    const shop = worked();
    const figure = expectCash(shop);
    expect(figure).toEqual({
      status: 'counted',
      net: 517n,
      commission: known(1091n),
      deliveryResult: known(100n),
      platformDiscounts: known(500n),
      cashback: known(0n),
      platformRefunds: known(0n),
      fees: known(174n),
      lostDisputes: known(0n),
    });
    expect(orderGoodsOf(shop.source()).gmv).toBe(6773n);
  });

  it("the adviser's example, 33.00 less 8.00 paid by the platform: the tax stays 3.00", () => {
    const shop = new Shop(true, [{ price: 3300n, platformDiscount: 800n }]);
    expect(expectCash(shop)).toMatchObject({
      net: -350n,
      commission: known(450n),
      platformDiscounts: known(800n),
    });
    // The goods without GST: the 25.00 paid less the 3.00 of GST.
    expect(orderGoodsOf(shop.source()).gmv).toBe(2200n);
  });

  it('refunded in full at the cost of the seller: -0.74', () => {
    const figure = expectCash(worked().refund('seller', 1n));
    expect(figure).toMatchObject({
      net: -74n,
      commission: known(0n),
      platformDiscounts: known(0n),
      platformRefunds: known(0n),
    });
  });

  it('refunded in full at the cost of the platform: -69.83', () => {
    const figure = expectCash(worked().refund('platform', 1n));
    expect(figure).toMatchObject({
      net: -6983n,
      commission: known(1091n),
      platformDiscounts: known(500n),
      platformRefunds: known(7500n),
    });
  });

  it('a lost dispute, repaid in part by the seller: -12.74', () => {
    const figure = expectCash(worked().dispute(8700n, { repaid: 6909n }));
    expect(figure).toMatchObject({ net: -1274n, lostDisputes: known(1791n) });
  });
});

describe.each([
  ['tax inside the price', true],
  ['tax on top of the price', false],
])('the cash identity, %s', (_name, taxInclusive) => {
  const three = { price: 1000n, quantity: 3n, platformDiscount: 100n };

  it('holds for a line with a share of the seller and one of the platform', () => {
    const shop = new Shop(taxInclusive, [
      { price: 8000n, platformDiscount: 300n, sellerDiscount: 700n },
    ]).fee(120n);
    expect(expectCash(shop).platformDiscounts).toEqual(known(300n));
    expect(expectCash(shop.refund('seller', 1n)).platformDiscounts).toEqual(known(0n));
  });

  it('holds after one of three units, and after the other two', () => {
    const shop = new Shop(taxInclusive, [three]).fee(33n);
    const first = expectCash(shop.refund('seller', 1n));
    expect(first.platformDiscounts.amount).toBeGreaterThan(60n);
    expect(expectCash(shop.refund('seller', 2n)).platformDiscounts).toEqual(known(0n));
  });

  it('holds when one unit is borne by the platform and another by the seller', () => {
    const shop = new Shop(taxInclusive, [three]).fee(33n);
    const paidByPlatform = expectCash(shop.refund('platform', 1n)).platformRefunds;
    expect(paidByPlatform.amount).toBeGreaterThan(0n);
    expect(expectCash(shop.refund('seller', 1n)).platformRefunds).toEqual(paidByPlatform);
    expectCash(shop.refund('platform', 1n));
  });

  it('holds for free delivery, cashback taken back in part, and several sellers and disputes', () => {
    const shop = new Shop(taxInclusive, [
      { price: 5000n, platformDiscount: 250n },
      { price: 3333n, quantity: 2n, part: 1 },
    ])
      .deliver(0n, 1100n)
      .deliver(1200n, 900n)
      .fee(301n)
      .fee(2500n)
      .credit(450n, 200n)
      .refund('seller', 1n, 1)
      .dispute(1000n, { repaid: 400n })
      .dispute(700n, { outcome: 'won', fundsReinstated: true })
      .dispute(900n, { fundsWithdrawn: false, outcome: null });
    const figure = expectCash(shop);
    expect(figure).toMatchObject({
      deliveryResult: known(-800n),
      cashback: known(250n),
      fees: known(2801n),
      lostDisputes: known(600n),
    });
  });

  it('holds for every small order, discount and order of refunds', () => {
    const bearers = ['seller', 'platform'] as const;
    let checked = 0;
    for (const price of [1n, 7n, 100n, 999n, 1000n]) {
      for (const platformDiscount of [0n, 1n, price / 3n, price]) {
        if (platformDiscount > price) continue;
        for (const quantity of [1n, 2n, 3n, 7n]) {
          for (const order of [0, 1, 2, 3, 5, 6]) {
            const shop = new Shop(taxInclusive, [{ price, quantity, platformDiscount }]);
            for (let unit = 0n; unit < quantity; unit += 1n) {
              const bearer = bearers[(order >> Number(unit % 3n)) & 1] ?? 'seller';
              const figure = shop.refund(bearer, 1n).figure();
              if (figure.net !== shop.left) {
                throw new Error(`${String(figure.net)} is not ${String(shop.left)}`);
              }
              checked += 1;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('the goods', () => {
  const shop = () => worked();
  const part = (ledgerState: 'pending' | 'recorded' | 'not-applicable') => ({
    ...(shop().source().sellerOrders[0] as OrderGoodsSource['sellerOrders'][number]),
    ledgerState,
  });

  it('wait for the seller ledger, and keep the GMV and the seller orders meanwhile', () => {
    expect(orderGoodsOf(shop().source({ sellerOrders: [part('pending')] }))).toEqual({
      state: 'waiting',
      gmv: 6773n,
      sellerOrderIds: ['part-0'],
      courierSellerOrders: 1,
      ledgerCommission: 1091n,
      platformDiscounts: null,
      platformRefunds: null,
    });
    expect(
      orderGoodsOf(shop().source({ sellerOrders: [part('recorded'), part('pending')] })).state,
    ).toBe('waiting');
  });

  it('are never recorded for an order older than the ledger, whatever else waits', () => {
    const goods = orderGoodsOf(
      shop().source({ sellerOrders: [part('pending'), part('not-applicable')] }),
    );
    expect(goods).toMatchObject({ state: 'not-recorded', platformDiscounts: null });
  });

  it.each(['seller', 'platform'] as const)(
    'wait for the ledger worker on a refund borne by the %s',
    (bearer) => {
      const source = shop().refund(bearer, 1n).source();
      const refunds = source.refunds.map((refund) => ({ ...refund, ledgerRecorded: false }));
      expect(orderGoodsOf({ ...source, refunds }).state).toBe('waiting');
    },
  );

  it('wait when a refund landed between the read of ordering and the one of the ledger', () => {
    expect(orderGoodsOf({ ...shop().refund('seller', 1n).source(), refunds: [] }).state).toBe(
      'waiting',
    );
  });

  it('refuse rows that cannot both be right', () => {
    const source = shop().refund('seller', 1n).source();
    const [row] = source.refundSales;
    const sales = (over: object) => ({ ...source, refundSales: [{ ...row, ...over } as never] });
    expect(() => orderGoodsOf(sales({ amount: 9000n }))).toThrow(RangeError);
    expect(() => orderGoodsOf(sales({ amount: 7000n }))).toThrow(RangeError);
    expect(() => orderGoodsOf({ ...source, refundSales: [] })).toThrow(RangeError);
    expect(() => orderGoodsOf(sales({ orderLineId: 'line-9' }))).toThrow(RangeError);
    expect(() => orderGoodsOf(sales({ orderLineId: null }))).toThrow(RangeError);
  });
});

describe('the cashback', () => {
  const credit = (over: Partial<OrderCashback> = {}): OrderCashback => ({
    funding: 'PLATFORM',
    state: 'granted',
    amount: 500n,
    clawedBack: 0n,
    currency: 'AUD',
    ...over,
  });

  it.each<[string, Partial<OrderCashback>, bigint]>([
    ['one given', {}, 500n],
    ['one that still waits in the wallet', { state: 'pending' }, 500n],
    ['one taken back in part', { clawedBack: 200n }, 300n],
    ['one that failed', { state: 'failed' }, 0n],
    ['one the seller pays', { funding: 'SELLER' }, 0n],
  ])('counts %s', (_name, over, amount) => {
    expect(cashbackOf([credit(over)], 'AUD')).toEqual(known(amount));
  });

  it('is a real zero without a credit, and unknown in another currency', () => {
    expect(cashbackOf([], 'AUD')).toEqual(known(0n));
    expect(cashbackOf([credit(), credit({ currency: 'JPY' })], 'AUD')).toEqual(open('unknown'));
  });

  it('refuses more taken back than given', () => {
    expect(() => cashbackOf([credit({ clawedBack: 501n })], 'AUD')).toThrow(RangeError);
  });
});

describe('the fees', () => {
  const fees = (state: OrderFees['state'], ...currencies: string[]) =>
    feesOf({ state, charges: currencies.map((currency) => feeChargeOf(174n, currency)) }, 'AUD');

  it('are the sum of the charges, a real zero without one', () => {
    expect(fees('read', 'AUD', 'AUD')).toEqual(known(348n));
    expect(fees('read')).toEqual(known(0n));
  });

  it('are never zero while they wait or cannot be read', () => {
    expect(fees('waiting')).toEqual(open('waiting'));
    expect(fees('waiting', 'AUD')).toEqual(open('waiting'));
    expect(fees('unreadable')).toEqual(open('unknown'));
    expect(fees('read', 'AUD', 'USD')).toEqual(open('unknown'));
    expect(fees('waiting', 'USD')).toEqual(open('unknown'));
  });
});

describe('the lost disputes', () => {
  const dispute = (over: Partial<OrderDispute> = {}): OrderDispute => ({
    disputeId: 'd1',
    amount: 8700n,
    currency: 'AUD',
    fundsWithdrawn: true,
    fundsReinstated: false,
    outcome: 'lost',
    ofOrderPayment: true,
    ...over,
  });
  const row = (kind: DisputeLedgerRow['kind'], amount: bigint, disputeId = 'd1') => ({
    disputeId,
    kind,
    amount,
  });
  const lost = (
    over: Partial<OrderDispute>,
    ledger: readonly DisputeLedgerRow[] = [],
    fees: OrderFees['state'] = 'read',
  ) => lostDisputesOf([dispute(over)], ledger, fees, 'AUD');

  it.each<[string, Partial<OrderDispute>, bigint]>([
    ['the whole amount while nobody decided the share of the seller', {}, 8700n],
    ['nothing for an inquiry', { fundsWithdrawn: false, outcome: null }, 0n],
    ['nothing for a dispute won', { outcome: 'won', fundsReinstated: true }, 0n],
    ['nothing for one won without a withdrawal', { outcome: 'won', fundsWithdrawn: false }, 0n],
    ['nothing for one lost and given back later', { fundsReinstated: true }, 0n],
  ])('are %s', (_name, over, amount) => {
    expect(lost(over)).toEqual(known(amount));
  });

  it('take off what the seller repaid, less what was given back to the seller', () => {
    expect(lost({}, [row('repaid', 6909n)])).toEqual(known(1791n));
    expect(lost({}, [row('repaid', 6909n), row('given-back', 1000n)])).toEqual(known(2791n));
    expect(
      lost({ fundsReinstated: true }, [row('repaid', 6909n), row('given-back', 6909n)]),
    ).toEqual(known(0n));
  });

  it.each<[string, Partial<OrderDispute>, DisputeLedgerRow[]]>([
    ['money is withdrawn without an outcome', { outcome: null }, []],
    ['it is won and the money is not back', { outcome: 'won' }, []],
    ['it is lost and the withdrawal was not seen', { fundsWithdrawn: false }, []],
    [
      'a seller repays one that withdrew nothing',
      { fundsWithdrawn: false, outcome: null },
      [row('repaid', 1n)],
    ],
    ['it is back and the seller still repays it', { fundsReinstated: true }, [row('repaid', 1n)]],
  ])('leave the order disputed while %s', (_name, over, ledger) => {
    expect(lost(over, ledger)).toEqual(open('disputed'));
  });

  it('never count a dispute of another payment or currency', () => {
    expect(lost({ ofOrderPayment: false })).toEqual(open('unknown'));
    expect(lost({ ofOrderPayment: false }, [], 'waiting')).toEqual(open('waiting'));
    expect(lost({ ofOrderPayment: false, fundsWithdrawn: false, outcome: null })).toEqual(
      known(0n),
    );
    expect(lost({ currency: 'USD' })).toEqual(open('unknown'));
  });

  it('wait for a dispute the ledger knows and payments did not report', () => {
    expect(lost({}, [row('repaid', 1n, 'd2')])).toEqual(open('waiting'));
  });
});

describe('an order with a part that is not known', () => {
  const delivery = (over: Partial<OrderDelivery>): OrderDelivery => ({
    status: 'confirmed',
    buyerPaid: 0n,
    fees: 0n,
    creditedByMistake: 0n,
    result: null,
    ...over,
  });

  it('waits, whole, until every owner was read', () => {
    const nothing = orderNetRevenueOf({
      goods: null,
      cashback: null,
      fees: null,
      lostDisputes: null,
      deliveries: [],
      recordedCommission: 0n,
    });
    expect(nothing.status).toBe('waiting');
    expect(nothing.net).toBeNull();
    for (const missing of ['goods', 'cashback', 'fees', 'lostDisputes'] as const) {
      const figure = worked().figure({ [missing]: null });
      expect(figure.status).toBe('waiting');
      expect(figure.net).toBeNull();
    }
  });

  it('waits while the ledger rows of reporting and the seller ledger differ', () => {
    // The worker is behind, and a refund's commission that came after the order was read.
    for (const recordedCommission of [0n, 1000n]) {
      const figure = worked().figure({ recordedCommission });
      expect(figure).toMatchObject({ status: 'waiting', net: null, commission: open('waiting') });
      expect(figure.fees).toEqual(known(174n));
    }
  });

  it.each<[string, readonly OrderDelivery[], string]>([
    ['has no row yet', [], 'waiting'],
    ['waits for a courier', [delivery({ status: 'waiting' })], 'waiting'],
    ['has a price nobody can read', [delivery({ status: 'unknown' })], 'unknown'],
    ['is older than the records', [delivery({ status: 'not-recorded' })], 'not-recorded'],
    [
      'was closed with money of the buyer',
      [delivery({ status: 'not-counted', buyerPaid: 1n })],
      'unknown',
    ],
    ['was closed with a fee', [delivery({ status: 'not-counted', fees: 1n })], 'unknown'],
    [
      'was closed with a credit by mistake',
      [delivery({ status: 'not-counted', creditedByMistake: 1n })],
      'unknown',
    ],
  ])('is left out when its delivery %s', (_name, deliveries, state) => {
    expect(worked().figure({ deliveries })).toMatchObject({
      status: state,
      net: null,
      deliveryResult: open(state),
    });
  });

  it('counts an estimate, a delivery closed without money, and a pickup', () => {
    const estimate = [delivery({ status: 'estimate', result: -50n })];
    expect(worked().figure({ deliveries: estimate }).net).toBe(367n);
    const closed = [delivery({ status: 'not-counted' })];
    expect(worked().figure({ deliveries: closed }).net).toBe(417n);
    const pickup = new Shop(true, [{ price: 8000n }]);
    expect(expectCash(pickup).deliveryResult).toEqual(known(0n));
  });

  it('takes the state no later event settles first', () => {
    const figure = (over: Partial<OrderNetRevenueInput>) => worked().figure(over).status;
    const unknown = { state: 'unknown', amount: null } as const;
    const disputed = { state: 'disputed', amount: null } as const;
    expect(figure({ cashback: null, lostDisputes: disputed })).toBe('disputed');
    expect(figure({ fees: unknown, lostDisputes: disputed })).toBe('unknown');
    expect(figure({ fees: unknown, deliveries: [delivery({ status: 'not-recorded' })] })).toBe(
      'not-recorded',
    );
  });
});

describe('a credit outside an order', () => {
  const credit = (over: Partial<PlatformCredit> = {}): PlatformCredit => ({
    source: 'promotions',
    creditId: 'credit-1',
    kind: 'referrer-reward',
    currency: 'AUD',
    givenAt: AT,
    amount: 1000n,
    takenBack: 0n,
    ...over,
  });

  it('is accepted from its own module, taken back at most in full', () => {
    expect(() => checkPlatformCredit(credit({ takenBack: 1000n }))).not.toThrow();
    expect(() =>
      checkPlatformCredit(credit({ source: 'wallet', kind: 'admin-credit' })),
    ).not.toThrow();
    expect(() =>
      checkPlatformCredit(credit({ source: 'wallet-points', kind: 'points-reward' })),
    ).not.toThrow();
  });

  it.each<[string, Partial<PlatformCredit>]>([
    ['a kind of another module', { kind: 'admin-credit' }],
    ['a kind of another module (wallet)', { source: 'wallet' }],
    ['a points reward among the admin credits', { source: 'wallet', kind: 'points-reward' }],
    ['a negative amount', { amount: -1n }],
    ['more taken back than given', { takenBack: 1001n }],
    ['a negative amount taken back', { takenBack: -1n }],
  ])('refuses %s', (_name, over) => {
    expect(() => checkPlatformCredit(credit(over))).toThrow(RangeError);
  });
});
