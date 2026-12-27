import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { SellerOrderDisputeDecided } from '../../commission-payouts';
import { OrderPaid, RefundSucceeded } from '../../ordering';
import type { EarnOrderPoints } from '../application/use-cases/earn-order-points.use-case';
import type { SettleOrderPoints } from '../application/use-cases/settle-order-points.use-case';
import { purchasePointsSubscriptions } from '../presentation/subscribers/purchase-points.subscriptions';
import { FacadeBuyerPast } from './facade-buyer-past';
import { FacadePurchasePeers } from './facade-purchase-peers';
import { LateBoundBuyerPast } from './late-bound-buyer-past';

// The two edges of the points of a purchase: what the other modules answer, and their events.

const AT = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <K extends string>(n: number): Id<K> => {
  const parsed = parseId<K>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const [ORDER, PART, BUYER] = [id<'Order'>(1), id<'SellerOrder'>(2), id<'Account'>(3)];

describe.each(['AU', 'ZZ'])('the edges of the points of a purchase in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');

  it('takes no refusal and no unknown for an answer', async () => {
    const refused = () => Promise.resolve(err({ code: 'access.denied' as const }));
    const peers = new FacadePurchasePeers(
      {
        purchase: refused,
        purchaseIds: refused,
        refundedSellerOrderIds: refused,
        purchaseHistory: refused,
      },
      {
        sellerOrderRelease: refused,
        sellerOrdersLostToDisputes: refused,
        recordSellerPoints: refused,
      },
      {
        customerAccountExists: refused,
        customerOwnSellers: refused,
        contactEmailOf: refused,
        customerAccountReturned: refused,
      },
      { buyerPlanAt: () => Promise.resolve({ state: 'unknown' }) },
      {
        offerPrimaryCategories: refused,
        offerSellUnits: refused,
        categoryTree: () => Promise.resolve(err({ code: 'catalog.categories-unavailable' })),
      },
      { hasDeliveryAddress: refused },
    );
    const window = { from: AT, to: AT.add({ hours: 1 }) };
    for (const ask of [
      () => peers.purchase(context, ORDER),
      () => peers.history(context, ORDER),
      () => peers.mainCategories(context, [id<'Offer'>(4)]),
      () => peers.accountComplete(context, BUYER),
      () => peers.accountReturned(context, BUYER),
      () => peers.release(context, PART),
      () => peers.accountExists(context, BUYER),
      () => peers.ownShops(context, BUYER, []),
      () => peers.planAt(context, BUYER, AT),
      () => peers.orders(context, window, null),
      () => peers.refunded(context, window, null),
      () => peers.lostSince(context, AT),
      () => peers.productsOf(context, [id<'Offer'>(4)]),
      () =>
        peers.chargeShop(context, {
          chargeId: id<'LoyaltyShopCharge'>(5),
          kind: 'CHARGE',
          orderId: ORDER,
          sellerOrderId: PART,
          sellerId: id<'Seller'>(6),
          amount: 80n,
          currency: 'AUD',
          taxRateBps: 1000,
          at: AT,
        }),
    ]) {
      await expect(ask()).rejects.toThrow(/^loyalty: no answer to /);
    }
  });

  describe('what activities and missions ask', () => {
    const unused = () => Promise.reject(new Error('not asked here'));
    const [A, B, GONE] = [id<'Offer'>(11), id<'Offer'>(12), id<'Offer'>(13)];
    const [MEAT, BEEF, TOYS] = [id<'Category'>(21), id<'Category'>(22), id<'Category'>(23)];
    const HIDDEN = id<'Category'>(24);
    const peersWith = ({ email = 'proven', address = true } = {}) =>
      new FacadePurchasePeers(
        {
          purchase: unused,
          purchaseIds: unused,
          refundedSellerOrderIds: unused,
          purchaseHistory: unused,
        },
        {
          sellerOrderRelease: unused,
          sellerOrdersLostToDisputes: unused,
          recordSellerPoints: unused,
        },
        {
          customerAccountExists: unused,
          customerOwnSellers: unused,
          contactEmailOf: () => Promise.resolve(ok(email === 'proven' ? 'a@example.com' : null)),
          customerAccountReturned: () => Promise.resolve(ok(true)),
        },
        { buyerPlanAt: unused },
        {
          offerSellUnits: unused,
          offerPrimaryCategories: () =>
            Promise.resolve(
              ok(
                new Map([
                  [A, BEEF],
                  [B, HIDDEN],
                ]),
              ),
            ),
          categoryTree: () =>
            Promise.resolve(
              ok([
                { id: MEAT, parentId: null },
                { id: BEEF, parentId: MEAT },
                { id: TOYS, parentId: null },
              ]),
            ),
        } as never,
        { hasDeliveryAddress: () => Promise.resolve(ok(address)) },
      );

    it('answers the main categories only, and leaves out what is in none now', async () => {
      expect(await peersWith().mainCategories(context, [A, B, GONE])).toEqual(new Map([[A, MEAT]]));
    });

    it('needs a proven email and an address for a complete account', async () => {
      expect(await peersWith().accountComplete(context, BUYER)).toBe(true);
      expect(await peersWith({ email: 'none' }).accountComplete(context, BUYER)).toBe(false);
      expect(await peersWith({ address: false }).accountComplete(context, BUYER)).toBe(false);
      expect(await peersWith().accountReturned(context, BUYER)).toBe(true);
    });

    it('says that a buyer has ordered while it cannot know', async () => {
      const last = (
        answer: unknown,
        back: Result<boolean, { code: 'access.unavailable' }> = ok(false),
      ) =>
        new FacadeBuyerPast(
          { ownLastOrderAt: () => Promise.resolve(answer as never) },
          { ownAccountReturned: () => Promise.resolve(back) },
        );
      expect(await last(ok({ lastOrderAt: null })).hasOrdered(context)).toBe(false);
      expect(await last(ok({ lastOrderAt: AT })).hasOrdered(context)).toBe(true);
      expect(await last(err({ code: 'access.denied' })).hasOrdered(context)).toBe(true);
      const bound = new LateBoundBuyerPast();
      expect(await bound.hasOrdered(context)).toBe(true);
      bound.bind(last(ok({ lastOrderAt: null })));
      expect(await bound.hasOrdered(context)).toBe(false);
      expect(await bound.hasReturned(context)).toBe(false);
      expect(await new LateBoundBuyerPast().hasReturned(context)).toBe(true);
      expect(await last(null, ok(true)).hasReturned(context)).toBe(true);
      const unknown = err({ code: 'access.unavailable' as const });
      expect(await last(null, unknown).hasReturned(context)).toBe(true);
    });
  });

  it('looks at the order or the part each event names, and fails a delivery that was refused', async () => {
    const asked: unknown[] = [];
    let answer: unknown = ok({ outcome: 'given' });
    const useCase = {
      execute: (_context: unknown, input: unknown) => {
        asked.push(input);
        return Promise.resolve(answer);
      },
    };
    const subscriptions = purchasePointsSubscriptions(
      useCase as unknown as EarnOrderPoints,
      useCase as unknown as SettleOrderPoints,
    );
    expect(subscriptions.map(({ event }) => event.type)).toEqual([
      OrderPaid.type,
      RefundSucceeded.type,
      SellerOrderDisputeDecided.type,
    ]);
    const deliver = () =>
      Promise.all(
        subscriptions.map((subscription) =>
          subscription.handle(
            { payload: { orderId: ORDER, sellerOrderId: PART } } as never,
            {} as never,
            context as never,
          ),
        ),
      );
    await deliver();
    expect(asked).toEqual([{ orderId: ORDER }, { sellerOrderId: PART }, { sellerOrderId: PART }]);
    answer = err({ code: 'validation.failed' });
    await expect(deliver()).rejects.toThrow('refused: validation.failed');
  });
});
