import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakePickupAddresses } from '../../../../test/support/ordering-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OrderState, SellerOrder } from '../domain/order';
import type { PickupAddressDependencies } from './pickup-address-flow';
import { ViewPickupAddresses } from './use-cases/view-pickup-addresses.use-case';

// Where the buyer collects a paid pickup (seller panel upgrade 0.2, condition R13), on both Market
// fixtures: the order's own buyer only, the pickup part only, from payment until it is collected,
// and nothing after a cancel or a full refund. The address is never even asked for otherwise.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ORDER = id<'Order'>(0x0d);
const BUYER = id<'Account'>(0xa1);
const STRANGER = id<'Account'>(0xa2);
const PICKUP_SELLER = id<'Seller'>(0x51);
const DELIVERY_SELLER = id<'Seller'>(0x52);
const PICKUP_PART = id<'SellerOrder'>(0x61);
const DELIVERY_PART = id<'SellerOrder'>(0x62);
const LINES = ['12 Sample Street', 'Sunnybank QLD 4109'];

describe.each(['AU', 'ZZ'] as const)('pickup addresses of an order in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const actorOf = (population: 'customer' | 'seller' | 'admin', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x71),
        sellerId: population === 'seller' ? PICKUP_SELLER : null,
      }),
    );
  const buyer = actorOf('customer', BUYER);

  let order: Pick<OrderState, 'id' | 'accountId' | 'status' | 'paymentState'>;
  let pickup: Partial<SellerOrder>;
  let refundedInFull: boolean;
  let factsMissing: boolean;
  let addresses: FakePickupAddresses;

  const execute = (context: CallContext = buyer, orderId: unknown = ORDER) => {
    const orders = {
      findOwn: (_market: MarketContext, asked: Id<'Order'>, accountId: Id<'Account'>) =>
        Promise.resolve(
          asked === order.id && accountId === order.accountId
            ? ({
                ...order,
                sellerOrders: [
                  pickup,
                  {
                    id: DELIVERY_PART,
                    sellerId: DELIVERY_SELLER,
                    deliveryMethod: 'instant',
                    fulfilment: 'to-ship',
                    cancelledAt: null,
                  },
                ],
              } as unknown as OrderState)
            : null,
        ),
      partFactsOf: () =>
        Promise.resolve(
          new Map(
            factsMissing
              ? []
              : [PICKUP_PART, DELIVERY_PART].map((part) => [
                  part,
                  { refundedInFull, autoCancelApplies: false, costOverCap: false },
                ]),
          ),
        ),
    } as unknown as PickupAddressDependencies['orders'];
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    return new ViewPickupAddresses(gate, {
      unitOfWork: new FakeUnitOfWork(),
      orders,
      pickupAddresses: addresses,
    }).execute(context, { orderId });
  };

  beforeEach(() => {
    order = { id: ORDER, accountId: BUYER, status: 'confirmed', paymentState: 'captured' };
    pickup = {
      id: PICKUP_PART,
      sellerId: PICKUP_SELLER,
      deliveryMethod: 'pickup',
      fulfilment: 'to-ship',
      cancelledAt: null,
    };
    refundedInFull = false;
    factsMissing = false;
    addresses = new FakePickupAddresses();
    addresses.lines.set(PICKUP_SELLER, LINES);
    addresses.lines.set(DELIVERY_SELLER, ['1 Never Shown Street']);
  });

  it('answers the pickup part only, read as the buyer for that seller order', async () => {
    expect(await execute()).toEqual({
      ok: true,
      value: [{ sellerId: PICKUP_SELLER, lines: LINES }],
    });
    expect(addresses.asked).toEqual([
      { context: buyer, sellerId: PICKUP_SELLER, sellerOrderId: PICKUP_PART },
    ]);
  });

  it('keeps the entry, without lines, when the address cannot be read now', async () => {
    addresses.lines.clear();
    expect(await execute()).toEqual({
      ok: true,
      value: [{ sellerId: PICKUP_SELLER, lines: null }],
    });
  });

  it("answers another buyer's order exactly as one that does not exist, and asks for no address", async () => {
    const foreign = await execute(actorOf('customer', STRANGER));
    const unknown = await execute(buyer, id<'Order'>(0x0e));

    expect(foreign).toEqual({ ok: false, error: { code: 'ordering.order-not-found' } });
    expect(foreign).toEqual(unknown);
    expect(addresses.asked).toEqual([]);
  });

  it.each(['seller', 'admin'] as const)('refuses a signed-in %s', async (population) => {
    expect(await execute(actorOf(population, BUYER))).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(addresses.asked).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['the order is not paid', () => (order = { ...order, status: 'pending-payment' })],
    ['the payment is not captured', () => (order = { ...order, paymentState: 'pending' as never })],
    ['the order is cancelled', () => (order = { ...order, status: 'cancelled' })],
    ['the part is cancelled', () => (pickup = { ...pickup, cancelledAt: {} as never })],
    ['the part is collected', () => (pickup = { ...pickup, fulfilment: 'delivered' })],
    ['the part is refunded in full', () => (refundedInFull = true)],
    ['the refund facts are missing', () => (factsMissing = true)],
  ])('shows no address, and asks for none, when %s', async (_when, change) => {
    change();
    expect(await execute()).toEqual({ ok: true, value: [] });
    expect(addresses.asked).toEqual([]);
  });
});
