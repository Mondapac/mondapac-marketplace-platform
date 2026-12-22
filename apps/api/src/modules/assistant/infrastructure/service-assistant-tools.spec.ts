import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { OrderingFacade, OwnOrderStatus } from '../../ordering';
import type { PromotionsFacade, PublicOffer } from '../../promotions';
import type { ProductRatingSummary, ReviewsFacade, SellerRatingSummary } from '../../reviews';
import type { SellersFacade } from '../../sellers';
import type { ShippingFacade } from '../../shipping';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { AssistantTools, ToolOutcome } from '../application/ports/assistant-tools';
import type { ToolRequest } from '../domain/tools';
import { ServiceAssistantTools } from './service-assistant-tools';

const SELLER = '0190a4b0-0000-7000-8000-0000000000a1';
const PRODUCT = '0190a4b0-0000-7000-8000-0000000000b1';
const PROMOTION = '0190a4b0-0000-7000-8000-0000000000c1';
const id = <T extends string>(value: string) => {
  const parsed = parseId<T>(value);
  if (!parsed.ok) throw new Error(value);
  return parsed.value;
};

const INNER_OUTCOME: ToolOutcome = { forModel: '{}', isError: false, cards: [], notices: [] };

interface Fakes {
  delivers?: boolean | 'fail';
  /** A service area code, or 'none' (no published store) or 'fail' (the read fails). */
  storeArea?: string;
  mayServe?: boolean;
  product?: Partial<ProductRatingSummary> | 'disabled' | 'fail';
  seller?: Partial<SellerRatingSummary>;
  offers?: readonly PublicOffer[] | 'disabled' | 'fail';
  orders?: readonly OwnOrderStatus[] | 'denied' | 'fail';
}

function setUp(fakes: Fakes = {}) {
  const seen = {
    contexts: [] as CallContext[],
    inner: [] as ToolRequest[],
    offersAsked: [] as { sellerId: Id<'Seller'> | null }[],
    serve: [] as [string | null, string | null][],
    ordersAsked: [] as { context: CallContext; reference: string | null }[],
  };
  const inner: AssistantTools = {
    run: (_context, request) => {
      seen.inner.push(request);
      return Promise.resolve(INNER_OUTCOME);
    },
  };
  const shipping = {
    deliversTo: (context: CallContext) => {
      seen.contexts.push(context);
      return Promise.resolve(
        fakes.delivers === 'fail'
          ? { ok: false, error: { code: 'shipping.unavailable' } }
          : { ok: true, value: fakes.delivers ?? true },
      );
    },
  } as unknown as ShippingFacade;
  const directory = {
    areaFor: (_market: string, postcode: string) =>
      postcode === '4000' ? { code: 'BNE', names: { en: 'Brisbane' } } : undefined,
    sellerMayServe: (_market: string, seller: string | null, buyer: string | null) => {
      seen.serve.push([seller, buyer]);
      return fakes.mayServe ?? seller === buyer;
    },
  } as unknown as ServiceAreaDirectory;
  const areas = {
    directoryOf: () => Promise.resolve(directory),
  } as unknown as ServiceAreaReader;
  const sellers = {
    publishedStoreSlugs: (context: CallContext, ids: readonly string[]) => {
      seen.contexts.push(context);
      if (fakes.storeArea === 'fail') {
        return Promise.resolve({ ok: false, error: { code: 'sellers.unavailable' } });
      }
      return Promise.resolve({
        ok: true,
        value: new Map(
          fakes.storeArea === 'none' ? [] : ids.filter((v) => v === SELLER).map((v) => [v, 'farm']),
        ),
      });
    },
    publishedStore: () =>
      Promise.resolve({
        ok: true,
        value: {
          name: 'Fresh Farm',
          serviceAreaCode: fakes.storeArea ?? 'BNE',
          sellingSince: 2024,
        },
      }),
  } as unknown as SellersFacade;
  const reviews = {
    productSummary: (context: CallContext) => {
      seen.contexts.push(context);
      if (fakes.product === 'disabled') {
        return Promise.resolve({ ok: false, error: { code: 'reviews.disabled' } });
      }
      if (fakes.product === 'fail') {
        return Promise.resolve({ ok: false, error: { code: 'reviews.unavailable' } });
      }
      return Promise.resolve({
        ok: true,
        value: {
          productId: id<'Product'>(PRODUCT),
          count: 12,
          averageTimes100: 433,
          histogram: [0, 1, 1, 4, 6],
          shown: true,
          ...fakes.product,
        },
      });
    },
    sellerSummary: () =>
      Promise.resolve({
        ok: true,
        value: {
          sellerId: id<'Seller'>(SELLER),
          count: 4,
          minimumCount: 10,
          meetsMinimum: false,
          averageTimes100: 300,
          histogram: [1, 0, 1, 1, 1],
          satisfiedBps: null,
          asDescribedBps: null,
          arrivedOkBps: null,
          ...fakes.seller,
        },
      }),
  } as unknown as ReviewsFacade;
  const promotions = {
    liveOffers: (context: CallContext, ask: { sellerId: Id<'Seller'> | null }) => {
      seen.contexts.push(context);
      seen.offersAsked.push(ask);
      if (fakes.offers === 'disabled') {
        return Promise.resolve({ ok: false, error: { code: 'promotions.disabled' } });
      }
      if (fakes.offers === 'fail') {
        return Promise.resolve({ ok: false, error: { code: 'promotions.unavailable' } });
      }
      return Promise.resolve({ ok: true, value: fakes.offers ?? [] });
    },
  } as unknown as PromotionsFacade;
  const ordering = {
    ownOrderStatuses: (context: CallContext, request: { reference: string | null }) => {
      seen.ordersAsked.push({ context, reference: request.reference });
      if (fakes.orders === 'denied') {
        return Promise.resolve({ ok: false, error: { code: 'access.denied' } });
      }
      if (fakes.orders === 'fail') {
        return Promise.resolve({ ok: false, error: { code: 'ordering.search-unavailable' } });
      }
      return Promise.resolve({ ok: true, value: fakes.orders ?? [] });
    },
  } as unknown as OrderingFacade;
  const tools = new ServiceAssistantTools(
    inner,
    shipping,
    areas,
    sellers,
    reviews,
    promotions,
    ordering,
  );
  return { tools, seen };
}

const offer = (overrides: Partial<PublicOffer> = {}): PublicOffer => ({
  ref: { kind: 'promotion', id: id<'Promotion'>(PROMOTION) },
  reward: { kind: 'fixed', amount: money(500n, 'AUD') },
  cap: null,
  minSpend: money(4000n, 'AUD'),
  startsAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
  endsAt: Temporal.Instant.from('2026-12-31T13:00:00Z'),
  audience: 'everyone',
  returningMinDays: null,
  oncePerCustomer: false,
  limitedAreas: false,
  limitedItems: false,
  timeZone: 'Australia/Brisbane',
  live: true,
  ...overrides,
});

describe.each(TEST_MARKET_IDS)('ServiceAssistantTools in market %s', (marketCode) => {
  const context: CallContext = testCallContext(
    testMarketContext(marketCode, 'default'),
    'anonymous',
  );

  it('passes every other tool to the wrapped tools unchanged', async () => {
    const { tools, seen } = setUp();
    const outcome = await tools.run(context, { tool: 'list_categories' });
    expect(outcome).toBe(INNER_OUTCOME);
    expect(seen.inner).toEqual([{ tool: 'list_categories' }]);
  });

  describe('check_delivery_area', () => {
    it('shows the Market answer and the area on a card; the model reads yes or no only', async () => {
      const { tools, seen } = setUp();
      const outcome = await tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: null,
      });
      expect(outcome.cards).toEqual([
        {
          kind: 'delivery-area',
          postcode: '4000',
          delivers: true,
          areaName: 'Brisbane',
          store: null,
        },
      ]);
      expect(JSON.parse(outcome.forModel)).toMatchObject({ postcode: '4000', delivers: true });
      expect(outcome.forModel).not.toContain('Brisbane');
      expect(seen.contexts).toEqual([context]);
    });

    it('answers for one store by its service area, and never serves where the Market does not', async () => {
      const served = await setUp().tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: SELLER,
      });
      expect(served.cards[0]).toMatchObject({
        store: { sellerId: SELLER, slug: 'farm', name: 'Fresh Farm', serves: true },
      });
      const otherArea = await setUp({ storeArea: 'GC' }).tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: SELLER,
      });
      expect(otherArea.cards[0]).toMatchObject({ store: { serves: false } });
      const closed = await setUp({ delivers: false, mayServe: true }).tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: SELLER,
      });
      expect(closed.cards[0]).toMatchObject({
        delivers: false,
        areaName: null,
        store: { serves: false },
      });
      // The model reads the store name as delimited seller text.
      expect(served.forModel).toContain('<<seller-text Fresh Farm seller-text>>');
    });

    it('answers not found for a store that is not published, and failed when a read fails', async () => {
      const missing = await setUp({ storeArea: 'none' }).tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: SELLER,
      });
      expect(missing).toMatchObject({ isError: true, cards: [] });
      const down = await setUp({ delivers: 'fail' }).tools.run(context, {
        tool: 'check_delivery_area',
        postcode: '4000',
        sellerId: null,
      });
      expect(down).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
    });
  });

  describe('review_summary', () => {
    it('shows a product rating card; the model reads the count only', async () => {
      const outcome = await setUp().tools.run(context, {
        tool: 'review_summary',
        subject: 'product',
        id: PRODUCT,
      });
      expect(outcome.cards).toEqual([
        {
          kind: 'rating',
          subject: 'product',
          id: PRODUCT,
          count: 12,
          averageTimes100: 433,
          histogram: [0, 1, 1, 4, 6],
          shown: true,
        },
      ]);
      expect(outcome.forModel).not.toContain('433');
      expect(JSON.parse(outcome.forModel)).toMatchObject({ reviews: 12 });
    });

    it('shows no stars for a store under the Market minimum of rated orders', async () => {
      const under = await setUp().tools.run(context, {
        tool: 'review_summary',
        subject: 'seller',
        id: SELLER,
      });
      expect(under.cards[0]).toMatchObject({
        shown: false,
        averageTimes100: null,
        histogram: null,
      });
      const over = await setUp({ seller: { meetsMinimum: true, count: 30 } }).tools.run(context, {
        tool: 'review_summary',
        subject: 'seller',
        id: SELLER,
      });
      expect(over.cards[0]).toMatchObject({ shown: true, averageTimes100: 300, count: 30 });
    });

    it('says reviews are not offered while they are off, and fails closed on a read fault', async () => {
      const off = await setUp({ product: 'disabled' }).tools.run(context, {
        tool: 'review_summary',
        subject: 'product',
        id: PRODUCT,
      });
      expect(off).toMatchObject({ isError: false, cards: [] });
      const down = await setUp({ product: 'fail' }).tools.run(context, {
        tool: 'review_summary',
        subject: 'product',
        id: PRODUCT,
      });
      expect(down).toMatchObject({ isError: true, notices: ['tool-failed'] });
    });
  });

  describe('list_offers', () => {
    it('shows the live offers on a card; the model reads how many only', async () => {
      const { tools, seen } = setUp({ offers: [offer()] });
      const outcome = await tools.run(context, { tool: 'list_offers', sellerId: null });
      expect(outcome.cards).toEqual([
        {
          kind: 'offers',
          sellerId: null,
          offers: [
            {
              promotionId: PROMOTION,
              reward: { kind: 'fixed', amount: money(500n, 'AUD') },
              cap: null,
              minSpend: money(4000n, 'AUD'),
              endsAt: '2026-12-31T13:00:00Z',
              timeZone: 'Australia/Brisbane',
              audience: 'everyone',
              oncePerCustomer: false,
              limitedAreas: false,
              limitedItems: false,
            },
          ],
        },
      ]);
      expect(JSON.parse(outcome.forModel)).toMatchObject({ offers: 1 });
      expect(outcome.forModel).not.toMatch(/500|4000|AUD/);
      expect(seen.offersAsked).toEqual([{ sellerId: null }]);
    });

    it('asks for one store only when it is a published store', async () => {
      const { tools, seen } = setUp();
      await tools.run(context, { tool: 'list_offers', sellerId: SELLER });
      expect(seen.offersAsked).toEqual([{ sellerId: SELLER }]);
      const missing = await setUp({ storeArea: 'none' }).tools.run(context, {
        tool: 'list_offers',
        sellerId: SELLER,
      });
      expect(missing).toMatchObject({ isError: true, cards: [] });
    });

    it('leaves out the first-order discount, says offers are off, and fails closed', async () => {
      const first = await setUp({ offers: [offer({ ref: { kind: 'first-order' } })] }).tools.run(
        context,
        { tool: 'list_offers', sellerId: null },
      );
      expect(first.cards).toEqual([{ kind: 'offers', sellerId: null, offers: [] }]);
      const off = await setUp({ offers: 'disabled' }).tools.run(context, {
        tool: 'list_offers',
        sellerId: null,
      });
      expect(off).toMatchObject({ isError: false, cards: [] });
      const down = await setUp({ offers: 'fail' }).tools.run(context, {
        tool: 'list_offers',
        sellerId: null,
      });
      expect(down).toMatchObject({ isError: true, notices: ['tool-failed'] });
    });
  });
  describe('order_status', () => {
    const ORDER = '0190a4b0-0000-7000-8000-0000000000d1';
    const market = testMarketContext(marketCode, 'default');
    const customer: CallContext = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id<'Account'>('0190a4b0-0000-7000-8000-0000000000e1'),
        sessionId: id<'Session'>('0190a4b0-0000-7000-8000-0000000000e2'),
        sellerId: null,
      }),
      'order-status-customer',
    );
    const status: OwnOrderStatus = {
      orderId: id<'Order'>(ORDER),
      reference: 'MP-7K3D-9QXA',
      status: 'confirmed',
      placedAt: Temporal.Instant.from('2026-12-20T01:00:00Z'),
      parts: [
        {
          sellerId: id<'Seller'>(SELLER),
          storeName: 'Fresh Farm',
          stage: 'preparing',
          deliveryMethod: 'instant',
        },
      ],
    };

    it('shows a guest the sign-in link and reads nothing', async () => {
      const { tools, seen } = setUp({ orders: [status] });
      const outcome = await tools.run(context, { tool: 'order_status', reference: null });
      expect(outcome).toMatchObject({
        isError: true,
        cards: [{ kind: 'page', page: 'account' }],
        notices: ['orders-sign-in'],
      });
      expect(seen.ordersAsked).toEqual([]);
    });

    it("reads the signed-in buyer's own orders with the buyer's context unchanged", async () => {
      const { tools, seen } = setUp({ orders: [status] });
      const outcome = await tools.run(customer, {
        tool: 'order_status',
        reference: 'MP-7K3D-9QXA',
      });
      expect(seen.ordersAsked).toEqual([{ context: customer, reference: 'MP-7K3D-9QXA' }]);
      expect(outcome.cards).toEqual([
        {
          kind: 'order-status',
          reference: 'MP-7K3D-9QXA',
          orders: [
            {
              orderId: ORDER,
              reference: 'MP-7K3D-9QXA',
              status: 'confirmed',
              placedAt: '2026-12-20T01:00:00Z',
              parts: [
                {
                  sellerId: SELLER,
                  storeName: 'Fresh Farm',
                  stage: 'preparing',
                  deliveryMethod: 'instant',
                },
              ],
            },
          ],
        },
      ]);
      // The model reads references, statuses and stages; the store name as seller text.
      expect(JSON.parse(outcome.forModel)).toMatchObject({
        orders: [
          {
            reference: 'MP-7K3D-9QXA',
            status: 'confirmed',
            parts: [{ store: '<<seller-text Fresh Farm seller-text>>', stage: 'preparing' }],
          },
        ],
      });
      expect(outcome.forModel).not.toContain(ORDER);
    });

    it('answers an empty card for no match, sign-in for a refused read, and failed on a fault', async () => {
      const empty = await setUp({ orders: [] }).tools.run(customer, {
        tool: 'order_status',
        reference: 'MP-0000-0000',
      });
      expect(empty.cards).toEqual([
        { kind: 'order-status', reference: 'MP-0000-0000', orders: [] },
      ]);
      const denied = await setUp({ orders: 'denied' }).tools.run(customer, {
        tool: 'order_status',
        reference: null,
      });
      expect(denied.notices).toEqual(['orders-sign-in']);
      const down = await setUp({ orders: 'fail' }).tools.run(customer, {
        tool: 'order_status',
        reference: null,
      });
      expect(down).toMatchObject({ isError: true, notices: ['tool-failed'] });
    });
  });
});
