import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { OrderNetRevenueFacts } from '../../ordering';
import type { CreditReportRow } from '../../promotions';
import { FacadeOrderNetRevenueSources } from './facade-order-net-revenue-sources';

// How the owners are read for the net revenue of an order (net revenue, PR 2.1), with in-memory
// facades: the order of the reads and the time each one begins, the owners' batch limit, an owner
// that cannot answer, and what is taken over of each answer. The rule on these figures is in
// domain/order-net-revenue.spec.ts, the tables in test/db/reporting-order-net-revenue.db-spec.ts.

const at = (second: number) =>
  Temporal.Instant.from('2032-05-10T02:00:00Z').add({ seconds: second });

describe.each(['AU', 'ZZ'] as const)('the sources of an order in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'mondapac'), 'system');
  const currency = code === 'AU' ? 'AUD' : 'JPY';

  const fact = (orderId: string, sellerOrders: readonly string[]): OrderNetRevenueFacts => ({
    orderId: orderId as Id<'Order'>,
    currency,
    paidAt: at(0),
    sellerOrders: sellerOrders.map((sellerOrderId) => ({
      sellerOrderId: sellerOrderId as Id<'SellerOrder'>,
      sellerId: 'seller' as Id<'Seller'>,
      ledgerState: 'recorded',
      lines: [
        {
          orderLineId: `${sellerOrderId}-line` as Id<'OrderLine'>,
          quantity: 1,
          goods: { amount: 7500n, tax: 682n },
          taxInclusive: code === 'AU',
          platformDiscount: 500n,
        },
      ],
    })),
    refunds: [
      {
        refundId: 'r1' as Id<'Refund'>,
        sellerOrderId: sellerOrders[0] as Id<'SellerOrder'>,
        lossBearer: 'seller',
        ledgerRecordedAt: at(1),
        lines: [],
      },
    ],
  });

  const setup = (facts: readonly OrderNetRevenueFacts[], failing: string | null = null) => {
    const calls: string[] = [];
    const sizes: number[] = [];
    const asked: unknown[] = [];
    let second = 0;
    const answer = <T>(name: string, rows: T, size = 0) => {
      calls.push(name);
      sizes.push(size);
      return Promise.resolve(
        name === failing ? err({ code: 'validation.failed' as const }) : ok(rows),
      );
    };
    type ListRequest = { readonly window: unknown; readonly after: string | null };
    const list = <T>(name: string, request: ListRequest, page: T) => {
      asked.push(request);
      return answer(name, page);
    };
    const reward = { creditId: 'p1', amount: 500n, currency, takenBack: 0n, givenAt: at(4) };
    const gift = { creditId: 'w1', amount: 900n, currency, takenBack: 250n, givenAt: at(3) };
    type PerSellerOrder = { readonly sellerOrderIds: readonly string[] };
    const perOrder =
      (name: string, rows: readonly { orderId: string }[]) =>
      (
        _: unknown,
        request: {
          readonly orderIds: readonly string[];
        },
      ) =>
        answer(
          name,
          rows.filter((row) => request.orderIds.includes(row.orderId)),
          request.orderIds.length,
        );
    const perPart =
      (name: string, rows: readonly { sellerOrderId: string }[]) =>
      (_: unknown, { sellerOrderIds }: PerSellerOrder) =>
        answer(
          name,
          rows.filter((row) => sellerOrderIds.includes(row.sellerOrderId)),
          sellerOrderIds.length,
        );
    const entry = (kind: string, amount: bigint, sourceId: string) => ({
      sellerOrderId: 'so1',
      orderLineId: 'so1-line',
      kind,
      amount,
      sourceId,
      currency,
    });
    const sources = new FacadeOrderNetRevenueSources(
      {
        orderNetRevenueFacts: perOrder('orders', facts),
        deliveryReportFacts: perPart('couriers', [{ sellerOrderId: 'so1' }]),
        sellerOrdersChanged: (_: unknown, request: ListRequest) =>
          list('changed', request, {
            items: [
              { orderId: 'o1', sellerOrderId: 'so1' },
              { orderId: 'o1', sellerOrderId: 'so2' },
            ],
            next: 'so2',
          }),
        refundsSucceeded: (_: unknown, request: ListRequest) =>
          list('refunds', request, { items: request.after === null ? ['r1'] : [], next: null }),
        refundReportFacts: () => answer('refund-facts', [{ refundId: 'r1', orderId: 'o1' }]),
      } as never,
      {
        ledgerReportEntries: perPart('commission', [
          entry('commission', 1091n, ''),
          entry('refund-commission', 91n, 'r1'),
          entry('cashback-seller', 7n, ''),
          // Never part of Mondapac's commission (ADR-0073 decision 7).
          entry('commission-tax', 109n, ''),
          entry('refund-commission-tax', 9n, 'r1'),
        ]),
        ledgerNetRevenueEntries: perPart('reversals', [
          entry('refund-sale', 8000n, 'r1'),
          entry('dispute-debit', 6909n, 'd1'),
          entry('dispute-reinstate', 9n, 'd1'),
        ]),
      } as never,
      {
        cashbackOfOrders: perOrder('cashback', [
          {
            orderId: 'o1',
            funding: 'PLATFORM',
            state: 'granted',
            amount: 5n,
            clawedBack: 0n,
            currency,
          } as never,
        ]),
        referralCredits: () => answer('referrals', referrals),
        referralCreditsGiven: (_: unknown, request: ListRequest) =>
          list('referrals-given', request, { credits: referrals, next: 'c4' }),
      } as never,
      {
        orderFeeFacts: perOrder('fees', [{ orderId: 'o1', state: 'read', charges: [] } as never]),
        orderDisputeFacts: perOrder('disputes', [
          { orderId: 'o1', disputeId: 'd1', outcome: 'lost' } as never,
        ]),
      } as never,
      {
        adminCredits: () => answer('admin-credits', [gift]),
        adminCreditsGiven: (_: unknown, request: ListRequest) =>
          list('gifts-given', request, { credits: [gift], next: null }),
        pointsCredits: () => answer('points-credits', [reward]),
        pointsCreditsGiven: (_: unknown, request: ListRequest) =>
          list('rewards-given', request, { credits: [reward], next: 'p2' }),
      } as never,
    );
    const now = () => at((second += 1));
    return { sources, calls, sizes, asked, now };
  };
  const referral = (over: Partial<CreditReportRow>): CreditReportRow => ({
    creditId: 'c1' as Id<'PromotionCredit'>,
    orderId: null,
    kind: 'referrer-reward',
    funding: 'PLATFORM',
    state: 'granted',
    amount: 1000n,
    clawedBack: 100n,
    currency,
    givenAt: at(2),
    ...over,
  });
  const referrals = [
    referral({}),
    referral({ creditId: 'c2' as Id<'PromotionCredit'>, state: 'failed' }),
    referral({ creditId: 'c3' as Id<'PromotionCredit'>, funding: 'SELLER' }),
    referral({ creditId: 'c4' as Id<'PromotionCredit'>, kind: 'cashback' }),
  ];

  it('reads the owners in the order their rows are written, and stamps each read at its start', async () => {
    const { sources, calls, now } = setup([fact('o1', ['so1', 'so2']), fact('o2', ['so3'])]);
    const read = await sources.orders(context, ['o1', 'o2', 'unpaid'], now);
    expect(calls).toEqual([
      'orders',
      'couriers',
      'commission',
      'reversals',
      'cashback',
      'fees',
      'disputes',
      // Again, for the decisions of the disputes just read.
      'reversals',
    ]);
    if (!read.ok) throw new Error(read.error.code);
    const [first, second] = read.value;
    expect(read.value).toHaveLength(2);
    expect(first?.goods.readAt).toEqual(at(1));
    expect(first?.cashback.readAt).toEqual(at(2));
    expect(first?.fees.readAt).toEqual(at(3));
    expect(first?.disputes.readAt).toEqual(at(4));
    expect(first?.goods.value).toMatchObject({
      orderId: 'o1',
      currency,
      sellerOrders: [
        { sellerOrderId: 'so1', courier: true, ledgerState: 'recorded' },
        { sellerOrderId: 'so2', courier: false },
      ],
      refunds: [{ refundId: 'r1', lossBearer: 'seller', ledgerRecorded: true }],
      refundSales: [{ refundId: 'r1', orderLineId: 'so1-line', amount: 8000n }],
      ledgerCommission: 1000n,
    });
    expect(first?.cashback.value).toHaveLength(1);
    expect(first?.disputes.value.ledger).toEqual([
      { disputeId: 'd1', kind: 'repaid', amount: 6909n },
      { disputeId: 'd1', kind: 'given-back', amount: 9n },
    ]);
    // An order an owner says nothing about: no fee yet is not a fee of zero.
    expect(second?.fees.value).toEqual({ state: 'waiting', charges: [] });
    expect(second?.disputes.value).toEqual({ disputes: [], ledger: [] });
    expect(second?.goods.value.ledgerCommission).toBe(0n);
  });

  it('never asks an owner for more than its limit, or for nothing', async () => {
    const parts = Array.from({ length: 150 }, (_, n) => `part-${String(n)}`);
    const { sources, calls, sizes, now } = setup([fact('o9', parts)]);
    expect((await sources.orders(context, ['o9'], now)).ok).toBe(true);
    expect(calls.filter((name) => name === 'commission')).toHaveLength(2);
    // No dispute, so no second read of the decisions.
    expect(calls.filter((name) => name === 'reversals')).toHaveLength(2);
    expect(Math.max(...sizes)).toBe(100);
    expect(Math.min(...sizes)).toBe(1);

    const none = setup([]);
    expect(await none.sources.orders(context, [], none.now)).toEqual(ok([]));
    expect(await none.sources.credits(context, 'wallet', [])).toEqual(ok([]));
    expect(none.calls).toEqual([]);
    expect(await none.sources.orders(context, ['unpaid'], none.now)).toEqual(ok([]));
    expect(none.calls).toEqual(['orders']);
  });

  it.each([
    ['orders', 'ordering'],
    ['couriers', 'ordering'],
    ['commission', 'commission-payouts'],
    ['reversals', 'commission-payouts'],
    ['cashback', 'promotions'],
    ['fees', 'payments'],
    ['disputes', 'payments'],
  ])('fails as a whole when the read of %s fails', async (name, owner) => {
    const { sources, now } = setup([fact('o1', ['so1'])], name);
    expect(await sources.orders(context, ['o1'], now)).toEqual(
      err({ code: 'reporting.source-unavailable', cause: `${owner} validation.failed` }),
    );
  });

  it('takes over the credits the platform paid outside an order', async () => {
    const { sources } = setup([]);
    expect(await sources.credits(context, 'promotions', ['c1'])).toEqual(
      ok([
        {
          source: 'promotions',
          creditId: 'c1',
          kind: 'referrer-reward',
          currency,
          givenAt: at(2),
          amount: 1000n,
          takenBack: 100n,
        },
        expect.objectContaining({ creditId: 'c2', amount: 0n, takenBack: 0n }),
      ]),
    );
    expect(await sources.credits(context, 'wallet', ['w1'])).toEqual(
      ok([
        {
          source: 'wallet',
          creditId: 'w1',
          kind: 'admin-credit',
          currency,
          givenAt: at(3),
          amount: 900n,
          takenBack: 250n,
        },
      ]),
    );
    const points = {
      source: 'wallet-points',
      creditId: 'p1',
      kind: 'points-reward',
      currency,
      givenAt: at(4),
      amount: 500n,
      takenBack: 0n,
    };
    expect(await sources.credits(context, 'wallet-points', ['p1'])).toEqual(ok([points]));
    const all = { from: null, to: at(9) };
    expect(await sources.creditsGiven(context, 'wallet-points', all, null)).toEqual(
      ok({ items: [points], next: 'p2' }),
    );
    for (const [name, source, owner] of [
      ['referrals', 'promotions', 'promotions'],
      ['admin-credits', 'wallet', 'wallet'],
      ['points-credits', 'wallet-points', 'wallet'],
    ] as const) {
      expect(await setup([], name).sources.credits(context, source, ['x'])).toEqual(
        err({ code: 'reporting.source-unavailable', cause: `${owner} validation.failed` }),
      );
    }
  });

  it('names the orders behind each change list, with the owner’s own cursor', async () => {
    const window = { from: at(0), to: at(9) };
    const { sources, asked, calls } = setup([]);
    expect(await sources.ordersChanged(context, 'orders', window, 'so0')).toEqual(
      ok({ items: ['o1', 'o1'], next: 'so2' }),
    );
    expect(asked).toEqual([{ window, after: 'so0', limit: 100 }]);
    expect(await sources.ordersChanged(context, 'refunds', window, null)).toEqual(
      ok({ items: ['o1'], next: null }),
    );
    calls.length = 0;
    // An empty page asks for no refund: the owner refuses an empty list.
    expect(await sources.ordersChanged(context, 'refunds', window, 'r1')).toEqual(
      ok({ items: [], next: null }),
    );
    expect(calls).toEqual(['refunds']);
    for (const [name, list] of [
      ['changed', 'orders'],
      ['refunds', 'refunds'],
      ['refund-facts', 'refunds'],
    ] as const) {
      expect(await setup([], name).sources.ordersChanged(context, list, window, null)).toEqual(
        err({ code: 'reporting.source-unavailable', cause: 'ordering validation.failed' }),
      );
    }
  });

  it('answers the credits given in a window as the credits by id', async () => {
    const window = { from: null, to: at(9) };
    const { sources } = setup([]);
    for (const [source, next] of [
      ['promotions', 'c4'],
      ['wallet', null],
    ] as const) {
      const byId = await sources.credits(context, source, ['any']);
      if (!byId.ok) throw new Error(byId.error.code);
      expect(await sources.creditsGiven(context, source, window, null)).toEqual(
        ok({ items: byId.value, next }),
      );
    }
    for (const [name, source, owner] of [
      ['referrals-given', 'promotions', 'promotions'],
      ['gifts-given', 'wallet', 'wallet'],
    ] as const) {
      expect(await setup([], name).sources.creditsGiven(context, source, window, null)).toEqual(
        err({ code: 'reporting.source-unavailable', cause: `${owner} validation.failed` }),
      );
    }
  });
});
