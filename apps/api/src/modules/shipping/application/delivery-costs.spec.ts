import { err, money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { MemoryFleetLedger } from '../../../../test/support/shipping-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MAX_DELIVERY_COST_IDS, SHIPPING_CARRIER_DELIVERY_VIEW } from '../contracts';
import { deliveryCostView } from '../domain/delivery-cost';
import {
  ShippingFacadeImplementation,
  type ShippingFacadeUseCases,
} from '../presentation/shipping.facade';
import type { ShippingDependencies } from './shipping-dependencies';
import { DeliveryCostsOf } from './use-cases/delivery-costs-of.use-case';

// What the platform paid fleets beyond the buyer's quote, for the admin Delivery costs list,
// through the facade, on both Market fixtures: the platform key under the admin's own context
// (never a seller, a customer or the system actor), the deduplicated id cap, one read-only unit
// scoped to the caller's Market, and only a seller order with a fallback or a fee answered. The
// SQL is in test/db/shipping-delivery-costs.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-04T09:00:00Z');
const KEY = SHIPPING_CARRIER_DELIVERY_VIEW.key;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe('the access declaration of deliveryCostsOf', () => {
  it('is the carrier-delivery platform key, and nothing else', () => {
    expect(DeliveryCostsOf.access.name).toBe('shipping.delivery-costs-of');
    expect(DeliveryCostsOf.access.rule).toEqual({ kind: 'permissions', allOf: [KEY] });
    expect(MAX_DELIVERY_COST_IDS).toBe(100);
  });
});

describe.each(['AU', 'ZZ'] as const)('delivery costs of seller orders in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const holders = new Set<string>();
  const check: AuthorisationCheck = {
    check: (context, declaration) => {
      const actor = context.actor;
      const allowed =
        actor.kind === 'authenticated' &&
        actor.population === 'admin' &&
        holders.has(actor.accountId) &&
        declaration.rule.kind === 'permissions' &&
        declaration.rule.allOf.every((key) => key === KEY);
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  };
  const actor = (population: 'admin' | 'seller' | 'customer', n: number, holds = false) => {
    const accountId = id<'Account'>(0xa000 + n);
    if (holds) holders.add(accountId);
    return testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x6000 + n),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
    );
  };
  const admin = actor('admin', 1, true);
  const adminWithoutKey = actor('admin', 2);
  const seller = actor('seller', 3, true);
  const customer = actor('customer', 4, true);
  const system = testCallContext(market, 'system', 'delivery-costs-0001');

  let ledger: MemoryFleetLedger;
  let unitOfWork: FakeUnitOfWork;
  let facade: ShippingFacadeImplementation;
  let reads: (readonly Id<'SellerOrder'>[])[];

  beforeEach(() => {
    ledger = new MemoryFleetLedger();
    reads = [];
    const costsOf = ledger.costsOf.bind(ledger);
    ledger.costsOf = (m, ids) => {
      reads.push(ids);
      return costsOf(m, ids);
    };
    unitOfWork = new FakeUnitOfWork();
    const deps = { unitOfWork, ledger } as unknown as ShippingDependencies;
    const costs = new DeliveryCostsOf(createUseCaseGate(markets, check), deps);
    facade = new ShippingFacadeImplementation({ costs } as unknown as ShippingFacadeUseCases);
  });

  const SO1 = id<'SellerOrder'>(0x501);
  const SO2 = id<'SellerOrder'>(0x502);
  const SO3 = id<'SellerOrder'>(0x503);
  const NONE = id<'SellerOrder'>(0x505);
  const minor = (amount: number) => money(BigInt(amount), currency);
  const fallback = (
    sellerOrderId: Id<'SellerOrder'>,
    fields: { overCap?: boolean; bookedPrice?: number | null; difference?: number | null } = {},
  ) => ({
    sellerOrderId,
    chargedFleet: 'uber_direct' as const,
    bookedFleet: 'zoom2u' as const,
    chargedQuote: minor(1000),
    bookedPrice: fields.bookedPrice === null ? null : minor(fields.bookedPrice ?? 1400),
    difference: fields.difference === null ? null : minor(fields.difference ?? 400),
    capMinor: 500,
    overCap: fields.overCap ?? false,
    recordedAt: T0,
  });
  const fee = (sellerOrderId: Id<'SellerOrder'>, n: number, amount: number) => ({
    id: id<'FleetFee'>(0xf00 + n),
    fleet: 'uber_direct' as const,
    sellerOrderId,
    reason: 'cancel' as const,
    amount: minor(amount),
    externalRef: `ref-${n}`,
    occurredAt: T0,
    recordedAt: T0,
  });

  it('answers a fallback and the summed fees, in one read-only read', async () => {
    ledger.fallbacks.set(`${market.marketId}|${SO1}`, fallback(SO1));
    ledger.fees.push(fee(SO1, 1, 150), fee(SO1, 2, 50), fee(SO2, 3, 75));

    const answer = await facade.deliveryCostsOf(admin, [SO1, SO2, NONE]);

    if (!answer.ok) throw new Error(answer.error.code);
    expect([...answer.value.keys()].sort()).toEqual([SO1, SO2]);
    expect(answer.value.get(SO1)).toEqual({
      sellerOrderId: SO1,
      fallbackFleet: 'zoom2u',
      bookedPrice: minor(1400),
      absorbed: minor(400),
      capMinor: 500,
      overCap: false,
      feesPaid: minor(200),
      chargedPrice: null,
      chargedOther: null,
    });
    // Fees only: no fallback, so no fleet, no absorbed cost and no cap.
    expect(answer.value.get(SO2)).toEqual({
      sellerOrderId: SO2,
      fallbackFleet: null,
      bookedPrice: null,
      absorbed: null,
      capMinor: null,
      overCap: false,
      feesPaid: minor(75),
      chargedPrice: null,
      chargedOther: null,
    });
    expect(reads).toHaveLength(1);
    expect(unitOfWork.units).toEqual([{ market: code, options: { readOnly: true } }]);
  });

  it('keeps a fallback whose price could not be read as over the cap', async () => {
    ledger.fallbacks.set(
      `${market.marketId}|${SO3}`,
      fallback(SO3, { overCap: true, bookedPrice: null, difference: null }),
    );
    const answer = await facade.deliveryCostsOf(admin, [SO3]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.get(SO3)).toMatchObject({
      fallbackFleet: 'zoom2u',
      bookedPrice: null,
      absorbed: null,
      overCap: true,
    });
  });

  it('refuses an admin without the key, a seller, a customer and the system actor', async () => {
    ledger.fees.push(fee(SO1, 1, 100));
    for (const context of [adminWithoutKey, seller, customer, system] as CallContext[]) {
      expect(await facade.deliveryCostsOf(context, [SO1])).toEqual(err({ code: 'access.denied' }));
    }
    expect(reads).toEqual([]);
  });

  it('removes duplicates before the cap of 100 and refuses more distinct ids', async () => {
    const hundred = Array.from({ length: 100 }, (_, n) => id<'SellerOrder'>(0x1000 + n));
    const repeated = await facade.deliveryCostsOf(admin, [...hundred, ...hundred.slice(0, 50)]);
    expect(repeated.ok && repeated.value.size).toBe(0);
    expect(reads[0]).toHaveLength(100);
    const tooMany = await facade.deliveryCostsOf(admin, [...hundred, id<'SellerOrder'>(0x2000)]);
    expect(tooMany).toEqual(err({ code: 'validation.failed' }));
    expect(reads).toHaveLength(1);
  });

  it('refuses a value that is not an id, and answers nothing for no ids without a read', async () => {
    for (const bad of [['not-an-id'], [42], null, 'x']) {
      expect(
        await facade.deliveryCostsOf(admin, bad as unknown as readonly Id<'SellerOrder'>[]),
      ).toEqual(err({ code: 'validation.failed' }));
    }
    const none = await facade.deliveryCostsOf(admin, []);
    expect(none.ok && none.value.size).toBe(0);
    expect(reads).toEqual([]);
  });

  it("never answers another Market's costs", async () => {
    ledger.fallbacks.set(`${other.marketId}|${SO1}`, fallback(SO1));
    const answer = await facade.deliveryCostsOf(admin, [SO1]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.size).toBe(0);
  });

  it('answers shipping.unavailable when the read unit fails', async () => {
    unitOfWork.run = <T, E>(): Promise<Result<T, E>> =>
      Promise.resolve(err({ code: 'unit.failed' }) as unknown as Result<T, E>);
    expect(await facade.deliveryCostsOf(admin, [SO1])).toEqual(
      err({ code: 'shipping.unavailable' }),
    );
  });

  it('builds the view from a fallback and fees', () => {
    expect(deliveryCostView(SO1, null, null)).toMatchObject({
      fallbackFleet: null,
      overCap: false,
    });
  });
});
