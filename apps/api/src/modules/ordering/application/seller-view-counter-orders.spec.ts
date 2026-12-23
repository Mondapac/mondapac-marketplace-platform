import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { SettingsFacade } from '../../settings';
import { ORDERING_SELLER_ORDER_VIEW } from '../contracts/permissions';
import type { AcceptanceRules } from '../domain/acceptance';
import { COUNTER_ORDERS_LIMIT, type CounterOrderRecord } from '../domain/counter-orders';
import { orderUnitKey, type OrderUnitKey, type OrderUnitLabel } from './ports/order-labels';
import { SellerViewCounterOrders } from './use-cases/seller-view-counter-orders.use-case';

// The orders of the Counter screen (panel sound, phase 3): the key and the session's own seller,
// the platform's switch, names in one catalogue call, and a failed read that is never "nothing
// waits".

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0xa3);
const NOW = Temporal.Instant.from('2026-11-22T20:00:00Z');
const LAMB: OrderUnitKey = { offerId: id(0xb1), variantId: id(0xd1) };
const RICE: OrderUnitKey = { offerId: id(0xb2), variantId: id(0xd2) };
const order = (n: number, over: Partial<CounterOrderRecord> = {}): CounterOrderRecord => ({
  sellerOrderId: id(n),
  reference: `MP-7K3D-9QX${n}-1`,
  method: 'same_day',
  acceptBy: NOW.add({ minutes: 20 }),
  lines: [
    { ...LAMB, quantity: 2 },
    { ...RICE, quantity: 1 },
  ],
  ...over,
});

describe.each(TEST_MARKETS)('the Counter screen of a seller in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let stored: { waiting: number; orders: readonly CounterOrderRecord[] };
  let reads: { sellerId: Id<'Seller'>; limit: number }[];
  let asked: (readonly OrderUnitKey[])[];
  let declared: AccessDeclaration[];
  let counterScreen: boolean;
  let manual: boolean;
  let broken: 'settings' | 'rules' | 'store' | 'names' | null;

  const actor = (population: 'admin' | 'seller' | 'customer', sellerId = SELLER): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? sellerId : null,
      }),
    );
  const label = (productName: string, variantLabel: string | null): OrderUnitLabel => ({
    productName,
    variantLabel,
    categoryId: null,
    productId: id(0xc1),
    primaryImageId: null,
  });
  const view = (context = actor('seller')) =>
    new SellerViewCounterOrders(
      createUseCaseGate(markets, {
        check: (_context, declaration) => {
          declared.push(declaration);
          return Promise.resolve({ allowed: true as const });
        },
      }),
      {
        unitOfWork: {
          run: (
            _market: unknown,
            work: () => Promise<unknown>,
            options?: { readOnly?: boolean },
          ) => (options?.readOnly === true ? work() : Promise.reject(new Error('not read-only'))),
        } as unknown as UnitOfWork,
        orders: {
          ofSeller: () => Promise.reject(new Error('not read here')),
          counterOf: (_market, sellerId, now, limit) => {
            expect(now).toEqual(NOW);
            reads.push({ sellerId, limit });
            return broken === 'store' ? Promise.reject(new Error('down')) : Promise.resolve(stored);
          },
        },
        policy: {
          acceptanceRules: () =>
            Promise.resolve(broken === 'rules' ? null : ({ enabled: manual } as AcceptanceRules)),
        },
        settings: {
          orderAlerts: () =>
            broken === 'settings'
              ? Promise.reject(new Error('down'))
              : Promise.resolve({ counterScreen } as Awaited<
                  ReturnType<SettingsFacade['orderAlerts']>
                >),
        },
        labels: {
          unitLabelsOf: (_context, keys) => {
            asked.push(keys);
            return broken === 'names'
              ? Promise.reject(new Error('down'))
              : Promise.resolve(new Map([[orderUnitKey(LAMB), label('Lamb shoulder', '1 kg')]]));
          },
        },
        clock: new FixedClock(NOW),
      },
    ).execute(context, {});

  beforeEach(() => {
    stored = { waiting: 0, orders: [] };
    reads = [];
    asked = [];
    declared = [];
    counterScreen = true;
    manual = true;
    broken = null;
  });

  it('answers no orders, without asking for a name', async () => {
    expect(await view()).toEqual(ok({ manual: true, waiting: 0, orders: [], now: NOW }));
    expect(asked).toEqual([]);
    expect(declared).toEqual([
      expect.objectContaining({
        rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
        whenSellerNotApproved: 'deny',
      }),
    ]);
  });

  it('names the products of all orders in one call; one without a name stays, unnamed', async () => {
    stored = { waiting: 60, orders: [order(1), order(2, { method: 'pickup', acceptBy: null })] };
    const lines = [
      { productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2 },
      { productName: null, variantLabel: null, quantity: 1 },
    ];
    expect(await view()).toEqual(
      ok({
        manual: true,
        waiting: 60,
        now: NOW,
        orders: [
          {
            sellerOrderId: id(1),
            reference: 'MP-7K3D-9QX1-1',
            method: 'same_day',
            acceptBy: NOW.add({ minutes: 20 }),
            lines,
          },
          {
            sellerOrderId: id(2),
            reference: 'MP-7K3D-9QX2-1',
            method: 'pickup',
            acceptBy: null,
            lines,
          },
        ],
      }),
    );
    expect(asked).toEqual([[LAMB, RICE]]);
    expect(reads).toEqual([{ sellerId: SELLER, limit: COUNTER_ORDERS_LIMIT }]);
  });

  it('keeps the orders on the screen when the catalogue fails', async () => {
    stored = { waiting: 1, orders: [order(1)] };
    broken = 'names';
    expect(await view()).toMatchObject({
      value: { waiting: 1, orders: [{ lines: [{ productName: null }, { productName: null }] }] },
    });
  });

  it('says when the Market accepts orders by itself', async () => {
    manual = false;
    expect(await view()).toMatchObject({ value: { manual: false } });
  });

  it('is refused, and reads nothing, while the platform has it closed', async () => {
    counterScreen = false;
    expect(await view()).toEqual(err({ code: 'ordering.counter-screen-off' }));
    expect(reads).toEqual([]);
  });

  it("reads the session's own seller only, and refuses a customer and an admin", async () => {
    const other = id<'Seller'>(0xb3);
    await view(actor('seller', other));
    expect(reads.map((read) => read.sellerId)).toEqual([other]);
    expect(await view(actor('customer'))).toEqual(err({ code: 'access.denied' }));
    expect(await view(actor('admin'))).toEqual(err({ code: 'access.denied' }));
    expect(reads).toHaveLength(1);
  });

  it.each(['settings', 'rules', 'store'] as const)(
    'is unavailable, never empty, when the %s cannot be read',
    async (part) => {
      broken = part;
      expect(await view()).toEqual(err({ code: 'access.unavailable' }));
    },
  );
});
