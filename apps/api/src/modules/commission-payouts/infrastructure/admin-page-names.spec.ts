import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { IdentityFacade } from '../../identity';
import { MAX_ORDER_LABELS, type OrderingOrderLabelsFacade } from '../../ordering';
import { IdentityAdminNames } from './identity-admin-names';
import { LateBoundOrderLabels } from './late-bound-order-labels';
import { OrderingOrderLabels } from './ordering-order-labels';

// The names on the payout and dispute pages (accounting PR 0.2): the calls stay under each owner's
// cap, a refusal or a fault gives no names, and no log holds a name, a reference or typed text.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const many = <T extends string>(count: number) =>
  Array.from({ length: count }, (_, n) => id<T>(n + 1));

describe.each(['AU', 'ZZ'] as const)('names of the admin pages in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system', 'cp-names');
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  describe('order labels', () => {
    const facade = (over: Partial<OrderingOrderLabelsFacade> = {}) => {
      const sizes: number[][] = [];
      const ordering: OrderingOrderLabelsFacade = {
        orderLabels: (_context, { orderIds, sellerOrderIds }) => {
          sizes.push([orderIds.length, sellerOrderIds.length]);
          return Promise.resolve(
            ok({
              orders: new Map(orderIds.map((order) => [order, `ref-${order}`])),
              sellerOrders: new Map(
                sellerOrderIds.map((part) => [part, { orderId: id<'Order'>(1), reference: part }]),
              ),
            }),
          );
        },
        orderOfReference: () => Promise.resolve(ok(null)),
        ownOrderLabels: () => Promise.reject(new Error('not a seller')),
        ownOrderOfReference: () => Promise.reject(new Error('not a seller')),
        ...over,
      };
      return { labels: new OrderingOrderLabels(ordering), sizes };
    };

    it('asks for any number of ids in calls under the cap, each id once', async () => {
      const { labels, sizes } = facade();
      const orderIds = many<'Order'>(MAX_ORDER_LABELS + 1);
      const answer = await labels.labelsOf(context, {
        orderIds: [...orderIds, orderIds[0]!],
        sellerOrderIds: many<'SellerOrder'>(3),
      });
      expect(answer.orders.size).toBe(MAX_ORDER_LABELS + 1);
      expect(answer.sellerOrders.size).toBe(3);
      expect(sizes).toEqual([
        [MAX_ORDER_LABELS, 3],
        [1, 0],
      ]);
      expect((await labels.labelsOf(context, {})).orders.size).toBe(0);
      expect(sizes).toHaveLength(2);
    });

    it('gives no labels without the key (no log) or on a fault (one log without the text)', async () => {
      const denied = facade({
        orderLabels: () => Promise.resolve(err({ code: 'access.denied' })),
      }).labels;
      expect((await denied.labelsOf(context, { orderIds: many(1) })).orders.size).toBe(0);
      expect(warn).not.toHaveBeenCalled();
      const broken = facade({
        orderLabels: () => Promise.reject(new Error('MP-7K3D-9QXA is broken')),
      }).labels;
      expect((await broken.labelsOf(context, { orderIds: many(1) })).orders.size).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('7K3D');
    });

    it('asks as the seller in a seller session, for its own parts only', async () => {
      const market = testMarketContext(code, 'default');
      const seller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(0xa1),
          sessionId: id<'Session'>(0x51),
          sellerId: id<'Seller'>(0x61),
        }),
        'cp-names-seller',
      );
      const part = id<'SellerOrder'>(2);
      const label = { orderId: id<'Order'>(1), reference: 'MP-7K3D-9QXA-2' };
      const { labels, sizes } = facade({
        orderOfReference: () => Promise.reject(new Error('the admin route')),
        ownOrderLabels: () =>
          Promise.resolve(ok({ orders: new Map(), sellerOrders: new Map([[part, label]]) })),
        ownOrderOfReference: () => Promise.resolve(ok(label.orderId)),
      });
      const answer = await labels.labelsOf(seller, { sellerOrderIds: [part] });
      expect(answer.sellerOrders.get(part)).toEqual(label);
      expect(sizes).toEqual([]);
      expect(await labels.orderOf(seller, 'MP-7K3D-9QXA')).toEqual({
        kind: 'found',
        orderId: label.orderId,
      });
    });

    it('says why a reference names no order, and passes a fault on', async () => {
      const answers = [
        [ok(id<'Order'>(1)), { kind: 'found', orderId: id<'Order'>(1) }],
        [ok(null), { kind: 'unknown' }],
        [err({ code: 'validation.failed' as const }), { kind: 'not-reference' }],
        [err({ code: 'access.denied' as const }), { kind: 'not-allowed' }],
      ] as const;
      for (const [answer, expected] of answers) {
        const { labels } = facade({ orderOfReference: () => Promise.resolve(answer) });
        expect(await labels.orderOf(context, 'MP-7K3D-9QXA')).toEqual(expected);
      }
      const { labels } = facade({ orderOfReference: () => Promise.reject(new Error('down')) });
      await expect(labels.orderOf(context, 'MP-7K3D-9QXA')).rejects.toThrow('down');
      // The gate answers a fault of the permission check instead of throwing.
      const unchecked = facade({
        orderOfReference: () => Promise.resolve(err({ code: 'access.unavailable' })),
      }).labels;
      await expect(unchecked.orderOf(context, 'MP-7K3D-9QXA')).rejects.toThrow(
        /^commission-payouts\.order-labels: access\.unavailable$/,
      );
    });

    it('has no labels and refuses a search until ordering is bound', async () => {
      const late = new LateBoundOrderLabels();
      expect((await late.labelsOf(context, { orderIds: many(1) })).orders.size).toBe(0);
      await expect(late.orderOf(context, 'MP-7K3D-9QXA')).rejects.toThrow('not bound');
      late.bind(facade().labels);
      expect((await late.labelsOf(context, { orderIds: many(1) })).orders.size).toBe(1);
      expect(await late.orderOf(context, 'MP-7K3D-9QXA')).toEqual({ kind: 'unknown' });
    });
  });

  describe('admin names', () => {
    type ChangeActors = IdentityFacade['changeActors'];
    const namesOf = (changeActors: unknown, ids: readonly Id<'Account'>[]) =>
      new IdentityAdminNames({ changeActors: changeActors as ChangeActors }).namesOf(context, ids);

    it('asks at most 100 accounts at a time and leaves out who has no name', async () => {
      const sizes: number[] = [];
      const names = await namesOf((_context: unknown, ids: readonly Id<'Account'>[]) => {
        sizes.push(ids.length);
        return Promise.resolve(
          ok(ids.map((accountId, n) => ({ accountId, displayName: n === 0 ? ' ' : `Admin ${n}` }))),
        );
      }, many<'Account'>(101));
      expect(sizes).toEqual([100, 1]);
      expect(names.size).toBe(99);
      expect(names.get(id<'Account'>(2))).toBe('Admin 1');
    });

    it('gives no names on a refusal or a fault, and logs no name', async () => {
      const ids = many<'Account'>(1);
      expect((await namesOf(() => Promise.resolve(err({ code: 'access.denied' })), ids)).size).toBe(
        0,
      );
      expect(warn).not.toHaveBeenCalled();
      const unchecked = () => Promise.resolve(err({ code: 'access.unavailable' }));
      expect((await namesOf(unchecked, ids)).size).toBe(0);
      expect((await namesOf(() => Promise.reject(new Error('Dana Ali')), ids)).size).toBe(0);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('Dana');
    });
  });
});
