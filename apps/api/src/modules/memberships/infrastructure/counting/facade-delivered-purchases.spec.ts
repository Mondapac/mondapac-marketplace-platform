import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { OrderingFacade } from '../../../ordering';
import { REFUND_REASONS } from '../../../ordering/domain/refund';
import {
  FacadeBuyerAccounts,
  FacadeDeliveredPurchases,
  refundCauseOf,
} from './facade-delivered-purchases';
import { LateBoundCountingPeers } from './late-bound-counting-peers';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const context = testCallContext(testMarketContext('AU', 'default'), 'system');
const request = { orderId: id<'Order'>(1), sellerOrderId: id<'SellerOrder'>(2) };
const refund = { amount: 500n, reason: 'damaged', lossReasonCode: null, requestedAt: T0 } as const;

describe('ordering as the club reads it', () => {
  const adapter = (answer: () => Promise<unknown>) =>
    new FacadeDeliveredPurchases({
      deliveredSellerOrderFacts: answer,
      deliveredPaidGoods: answer,
    } as unknown as OrderingFacade);

  it('says which refund reasons are a fault of the seller or the delivery', () => {
    const faults = REFUND_REASONS.filter(
      (reason) => refundCauseOf({ reason, lossReasonCode: null }) === 'fault',
    );
    expect([...faults].sort()).toEqual([
      'damaged',
      'not-as-described',
      'not-received',
      'seller-cancelled',
      'wrong-item',
    ]);
    expect(refundCauseOf({ reason: 'other', lossReasonCode: 'carrier-loss' })).toBe('fault');
  });

  it('maps one delivered seller order, never the seller amounts', async () => {
    const facts = {
      ...request,
      sellerId: id<'Seller'>(3),
      customerAccountId: id<'Account'>(4),
      currency: 'AUD',
      goods: 1n,
      paidGoods: 4400n,
      paidGoodsRefunds: [refund],
      deliveredAt: T0,
    };
    expect(await adapter(() => Promise.resolve(ok(facts))).one(context, request)).toEqual({
      ...request,
      accountId: id<'Account'>(4),
      deliveredAt: T0,
      currency: 'AUD',
      paidGoods: 4400n,
      refunds: [{ amount: 500n, cause: 'fault', requestedAt: T0 }],
    });
    expect(
      await adapter(() => Promise.resolve(ok({ ...facts, paidGoods: null }))).one(context, request),
    ).toBe('not-countable');
  });

  it('tells "nothing to count" from "try again"', async () => {
    const one = (code: string) =>
      adapter(() => Promise.resolve(err({ code }))).one(context, request);
    expect(await one('ordering.facts-unavailable')).toBe('not-countable');
    expect(await one('ordering.order-not-found')).toBe('not-countable');
    expect(await one('access.denied')).toBe('unavailable');
    const down = adapter(() => Promise.reject(new Error('down')));
    expect(await down.one(context, request)).toBe('unavailable');
    expect(await down.page(context, { from: T0, to: T0, after: null, limit: 1 })).toBe(
      'unavailable',
    );
  });

  it('leaves seller orders without a recorded amount out of a page and counts them', async () => {
    const item = {
      ...request,
      customerAccountId: id<'Account'>(4),
      deliveredAt: T0,
      currency: 'AUD',
      paidGoods: 100n,
      refunds: [],
    };
    const page = adapter(() =>
      Promise.resolve(ok({ items: [item, { ...item, paidGoods: null }], next: null })),
    );
    expect(await page.page(context, { from: T0, to: T0, after: null, limit: 5 })).toMatchObject({
      items: [{ paidGoods: 100n }],
      uncountable: 1,
      next: null,
    });
  });
});

describe('the buyer accounts and the unbound peers', () => {
  it('answers the ids that exist, and unavailable when one cannot be read', async () => {
    const accounts = new FacadeBuyerAccounts({
      customerAccountExists: (_c, accountId) =>
        accountId === id(9)
          ? Promise.reject(new Error('down'))
          : Promise.resolve(ok({ exists: accountId === id(4) })),
    });
    expect(await accounts.existing(context, [id(4), id(5)])).toEqual(new Set([id(4)]));
    expect(await accounts.existing(context, [id(4), id(9)])).toBe('unavailable');
  });

  it('refuses until bound', async () => {
    const peers = new LateBoundCountingPeers();
    expect(await peers.purchases.one(context, request)).toBe('unavailable');
    expect(await peers.purchases.page(context, { from: T0, to: T0, after: null, limit: 1 })).toBe(
      'unavailable',
    );
    expect(await peers.accounts.existing(context, [id(4)])).toBe('unavailable');
    peers.bind({
      purchases: {
        one: () => Promise.resolve('not-countable'),
        page: () => Promise.resolve('unavailable'),
      },
      accounts: { existing: () => Promise.resolve(new Set()) },
    });
    expect(await peers.purchases.one(context, request)).toBe('not-countable');
  });
});
