import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeShipping } from '../../../../test/support/ordering-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { AdminCarrierDetailView } from '../../shipping';
import { FacadeCarrierDetailReader } from '../infrastructure/facade-carrier-detail.reader';
import { AdminViewOrderDelivery } from './use-cases/admin-view-order-delivery.use-case';
import type { OrderRepository } from './ports/order.repository';

// The delivery section's data of the admin order page: ordering asks shipping's facade once per
// seller part (never reading shipping's tables), keeps only the parts that have a booking, and
// answers "not available" (never "no courier") for an admin without shipping's key or when
// shipping fails, so the order page still opens. Both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-04T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ORDER = id<'Order'>(0x10);
const SO1 = id<'SellerOrder'>(0x501);
const SO2 = id<'SellerOrder'>(0x502);

const detail = (sellerOrderId: Id<'SellerOrder'>): AdminCarrierDetailView => ({
  sellerOrderId,
  fleet: 'uber_direct',
  progress: 'exception',
  carrierStatus: 'DELIVERY_FAILED',
  carrierReference: 'del_8f3',
  trackingUrl: 'https://track.example/x',
  proofOfDelivery: false,
  proof: null,
  delay: null,
  bookedAt: T0,
  updatedAt: T0.add({ minutes: 30 }),
  lastPolledAt: null,
  fleetCost: null,
  feesPaid: null,
  charges: null,
});

describe.each(['AU', 'ZZ'] as const)(
  'the delivery of an order for an admin in market %s',
  (code) => {
    const market = testMarketContext(code, 'default');
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(0x601),
        sessionId: id<'Session'>(0x602),
        sellerId: null,
      }),
    );
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const orders = {
      findById: (_m: unknown, orderId: Id<'Order'>) =>
        Promise.resolve(orderId === ORDER ? { sellerOrders: [{ id: SO1 }, { id: SO2 }] } : null),
    } as unknown as OrderRepository;
    let shipping: FakeShipping;
    let useCase: AdminViewOrderDelivery;

    beforeEach(() => {
      shipping = new FakeShipping();
      useCase = new AdminViewOrderDelivery(gate, {
        unitOfWork: new FakeUnitOfWork(),
        orders,
        carrierDetail: new FacadeCarrierDetailReader(shipping),
      });
    });

    const run = (orderId: unknown = ORDER): Promise<Result<unknown, { code: string }>> =>
      useCase.execute(admin, { orderId });

    it('answers the parts that have a booking, and nothing for a part without one', async () => {
      shipping.carrierDetails.set(SO2, detail(SO2));
      const answer = await useCase.execute(admin, { orderId: ORDER });
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value.available).toBe(true);
      expect([...answer.value.parts.keys()]).toEqual([SO2]);
    });

    it('answers not available when the admin lacks shipping’s key', async () => {
      shipping.carrierDetails.set(SO1, detail(SO1));
      shipping.carrierDetailRefusal = 'access.denied';
      const answer = await useCase.execute(admin, { orderId: ORDER });
      expect(answer).toEqual(ok({ available: false, parts: new Map() }));
    });

    it('answers not available, and does not fail the page, when shipping fails', async () => {
      shipping.carrierDetailRefusal = 'shipping.unavailable';
      const answer = await useCase.execute(admin, { orderId: ORDER });
      expect(answer).toEqual(ok({ available: false, parts: new Map() }));
    });

    it('refuses an unknown order and a malformed id', async () => {
      expect(await run(id<'Order'>(0x99))).toEqual(err({ code: 'ordering.order-not-found' }));
      expect(await run('nope')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  },
);
