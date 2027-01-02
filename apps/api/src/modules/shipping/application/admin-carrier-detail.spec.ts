import { err, money, parseId, Temporal, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { realEffectiveKeys } from '../../../../test/support/permission-registry';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { MemoryBookings, MemoryFleetLedger } from '../../../../test/support/shipping-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SHIPPING_CARRIER_DELIVERY_VIEW } from '../contracts';
import type { CarrierBooking, CarrierProgress } from '../domain/carrier-booking';
import type { CarrierCharge } from '../domain/carrier-charge';
import type { FleetCode } from '../domain/fleet';
import {
  ShippingFacadeImplementation,
  type ShippingFacadeUseCases,
} from '../presentation/shipping.facade';
import type { ShippingDependencies } from './shipping-dependencies';
import { AdminCarrierDetail } from './use-cases/admin-carrier-detail.use-case';

// The courier and fleet cost of one seller order for the delivery section of the admin order
// page, through the facade, on both Market fixtures: the two keys under the admin's own context
// (sellers and customers never hold them), the carrier reference and tracking link only for an
// admin who also holds ordering.order.view, the fleet cost of a fallback booking, and one
// read-only read scoped to the caller's Market.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-11-16T09:00:00Z');
const KEY = SHIPPING_CARRIER_DELIVERY_VIEW.key;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(['AU', 'ZZ'] as const)(
  'admin carrier detail of a seller order in market %s',
  (code) => {
    const market = testMarketContext(code, 'default');
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const keysOf = realEffectiveKeys();

    /** Each actor's role, as identity would read it; the keys go through the real registry. */
    const grants = new Map<
      string,
      { scope: 'platform' | 'seller'; kind: 'system' | 'custom'; keys: string[] }
    >();
    // A real-shaped check: a customer holds no key, a seller holds only seller-scope keys, an
    // admin holds the keys of its role that the registry declares in the platform scope.
    const check: AuthorisationCheck = {
      check: (context, declaration) => {
        const actor = context.actor;
        if (actor.kind !== 'authenticated' || declaration.rule.kind !== 'permissions') {
          return Promise.resolve({ allowed: false, denial: { code: 'access.denied' } });
        }
        const grant = grants.get(actor.accountId);
        const held = keysOf({
          population: actor.population,
          accountId: actor.accountId,
          sellerId: actor.sellerId,
          grant:
            grant === undefined
              ? null
              : {
                  roleId: id<'Role'>(0x77),
                  kind: grant.kind,
                  scope: grant.scope,
                  sellerId: grant.scope === 'seller' ? actor.sellerId : null,
                  storedKeys: grant.keys,
                },
        });
        const { allOf } = declaration.rule;
        return Promise.resolve(
          allOf.length > 0 && allOf.every((key) => held.has(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        );
      },
    };

    const actor = (
      population: 'admin' | 'seller' | 'customer',
      n: number,
      grant?: { scope: 'platform' | 'seller'; kind: 'system' | 'custom'; keys: string[] },
    ): CallContext => {
      const accountId = id<'Account'>(0xa000 + n);
      if (grant !== undefined) grants.set(accountId, grant);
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

    const admin = actor('admin', 1, {
      scope: 'platform',
      kind: 'custom',
      keys: [KEY, 'ordering.order.view'],
    });
    const adminShippingOnly = actor('admin', 5, { scope: 'platform', kind: 'custom', keys: [KEY] });
    const adminWithoutKey = actor('admin', 2, {
      scope: 'platform',
      kind: 'custom',
      keys: ['ordering.order.view'],
    });
    // A seller's system role holds every seller key; none is a platform key.
    const seller = actor('seller', 3, { scope: 'seller', kind: 'system', keys: [] });
    const customer = actor('customer', 4);
    const system = testCallContext(market, 'system', 'carrier-progress-0001');

    let bookings: MemoryBookings;
    let ledger: MemoryFleetLedger;
    let unitOfWork: FakeUnitOfWork;
    let facade: ShippingFacadeImplementation;

    beforeEach(() => {
      bookings = new MemoryBookings();
      ledger = new MemoryFleetLedger();
      unitOfWork = new FakeUnitOfWork();
      const zones = new Map([[id<'Seller'>(0x51), 'Pacific/Chatham']]);
      const pickups = { zonesOf: () => Promise.resolve(ok(zones)) };
      const policy = { timeZone: () => 'UTC' };
      const deps = {
        unitOfWork,
        bookings,
        ledger,
        pickups,
        policy,
      } as unknown as ShippingDependencies;
      const detail = new AdminCarrierDetail(createUseCaseGate(markets, check), deps);
      facade = new ShippingFacadeImplementation({ detail } as unknown as ShippingFacadeUseCases);
    });

    const SO1 = id<'SellerOrder'>(0x501);
    const SO2 = id<'SellerOrder'>(0x502);

    const book = (
      m: MarketContext,
      sellerOrderId: Id<'SellerOrder'>,
      fields: { fleet?: FleetCode; progress?: CarrierProgress; carrierStatus?: string } & Partial<
        Pick<CarrierBooking, 'delay' | 'proof' | 'chargedQuote' | 'chargesOverCapAt'>
      > = {},
    ) => {
      const booking: CarrierBooking = {
        id: id<'CarrierBooking'>(0xb000 + bookings.rows.size),
        sellerOrderId,
        orderId: id<'Order'>(0x0a),
        sellerId: id<'Seller'>(0x51),
        fleet: fields.fleet ?? 'mondapac_drive',
        carrierReference: `REF-${sellerOrderId}`,
        progress: fields.progress ?? 'booked',
        carrierStatus: fields.carrierStatus ?? 'SCHEDULED',
        statusAt: null,
        version: 1,
        trackingUrl: 'https://track.example/abc',
        podRecordedAt: null,
        delay: fields.delay ?? null,
        proof: fields.proof ?? null,
        chargedQuote: fields.chargedQuote ?? null,
        chargesOverCapAt: fields.chargesOverCapAt ?? null,
        polledAt: T0.add({ minutes: 45 }),
        createdAt: T0,
        pickedUpAt: null,
        deliveredAt: null,
        updatedAt: T0.add({ minutes: 10 }),
      };
      bookings.rows.set(`${m.marketId}|${sellerOrderId}`, booking);
    };

    it('keeps the delay and how it was handed over after the delivery', async () => {
      const dueAt = T0.add({ hours: 1 });
      const estimatedArrivalAt = T0.add({ hours: 2 });
      book(market, SO1, {
        progress: 'delivered',
        delay: { dueAt, estimatedArrivalAt, lateMinutes: 60, reportedAt: T0 },
        proof: { method: null, attempt: 2, temperatureCelsius: -3.5 },
      });
      const answer = await facade.adminCarrierDetail(admin, SO1);
      expect(answer.ok && answer.value).toMatchObject({
        proofOfDelivery: false,
        proof: { method: null, attempt: 2, temperatureCelsius: -3.5, recordedAt: null },
        delay: { dueAt, estimatedArrivalAt, lateMinutes: 60, zone: 'Pacific/Chatham' },
      });
    });

    it('declares the shipping key and the order key as its rule', () => {
      expect(AdminCarrierDetail.access.rule).toEqual({
        kind: 'permissions',
        allOf: [KEY, 'ordering.order.view'],
      });
    });

    it('answers the courier card with the reference and link, in one read-only unit', async () => {
      book(market, SO1, {
        fleet: 'uber_direct',
        progress: 'picked-up',
        carrierStatus: 'PICKED_UP',
      });

      const answer = await facade.adminCarrierDetail(admin, SO1);

      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value).toMatchObject({
        sellerOrderId: SO1,
        fleet: 'uber_direct',
        progress: 'picked-up',
        carrierStatus: 'PICKED_UP',
        carrierReference: `REF-${SO1}`,
        trackingUrl: 'https://track.example/abc',
        proofOfDelivery: false,
        proof: null,
        delay: null,
        bookedAt: T0,
        updatedAt: T0.add({ minutes: 10 }),
        fleetCost: null,
        feesPaid: null,
        charges: null,
      });
      expect(unitOfWork.units).toEqual([{ market: code, options: { readOnly: true } }]);
    });

    it('adds the fleet cost of a fallback booking and the fees fleets charged the platform', async () => {
      book(market, SO1, { fleet: 'uber_direct' });
      ledger.fallbacks.set(`${market.marketId}|${SO1}`, {
        sellerOrderId: SO1,
        chargedFleet: 'mondapac_drive',
        bookedFleet: 'uber_direct',
        chargedQuote: money(990n, 'AUD'),
        bookedPrice: money(1240n, 'AUD'),
        difference: money(250n, 'AUD'),
        capMinor: 300,
        overCap: false,
        recordedAt: T0,
      });
      for (const [n, amount] of [
        [1, 100n],
        [2, 50n],
      ] as const) {
        await ledger.recordFee(market, {
          id: id<'FleetFee'>(0xf00 + n),
          fleet: 'uber_direct',
          sellerOrderId: SO1,
          reason: 'waiting',
          amount: money(amount, 'AUD'),
          externalRef: `fee-${n}`,
          occurredAt: T0,
          recordedAt: T0,
        });
      }

      const answer = await facade.adminCarrierDetail(admin, SO1);

      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value?.fleetCost).toEqual({
        chargedFleet: 'mondapac_drive',
        bookedFleet: 'uber_direct',
        chargedQuote: money(990n, 'AUD'),
        bookedPrice: money(1240n, 'AUD'),
        absorbed: money(250n, 'AUD'),
        capMinor: 300,
        overCap: false,
      });
      expect(answer.value?.feesPaid).toEqual(money(150n, 'AUD'));
    });

    it('shows what the courier says it charged, the trip apart from waiting and a cancellation', async () => {
      book(market, SO1, {
        fleet: 'mondapac_drive',
        chargedQuote: money(1000n, 'AUD'),
        chargesOverCapAt: T0,
      });
      const live = [...bookings.rows.values()].at(-1)!;
      const charge = (n: number, kind: CarrierCharge['kind'], amount: bigint) => ({
        externalRef: `line-${n}`,
        kind,
        amount: money(amount, 'AUD'),
        tax: money(0n, 'AUD'),
        capped: false,
        occurredAt: T0,
        recordedAt: T0,
      });
      await ledger.recordCharge(market, live, charge(1, 'delivery-fee', 1200n));
      await ledger.recordCharge(market, live, charge(2, 'waiting-fee', 300n));
      await ledger.recordCharge(market, live, charge(3, 'credit', -100n));
      await ledger.recordCharge(
        market,
        { ...live, id: id<'CarrierBooking'>(0xbb), fleet: 'uber_direct' },
        charge(4, 'cancellation-fee', 250n),
      );
      ledger.charges.at(-1)!.superseded = true;

      const answer = await facade.adminCarrierDetail(admin, SO1);

      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value?.charges).toEqual({
        delivery: money(1200n, 'AUD'),
        waiting: money(300n, 'AUD'),
        cancellation: null,
        credit: money(-100n, 'AUD'),
        replaced: money(250n, 'AUD'),
        total: money(1650n, 'AUD'),
        quote: money(1000n, 'AUD'),
        overCap: true,
      });
      expect(answer.value?.feesPaid).toBeNull();
    });

    it('answers null for a seller order without a booking and for one of another Market', async () => {
      book(other, SO2);
      const none = await facade.adminCarrierDetail(admin, SO1);
      const foreign = await facade.adminCarrierDetail(admin, SO2);
      expect(none.ok && none.value).toBeNull();
      expect(foreign.ok && foreign.value).toBeNull();
    });

    it('refuses an admin missing either key, a seller, a customer and the system actor', async () => {
      book(market, SO1);
      for (const context of [adminShippingOnly, adminWithoutKey, seller, customer, system]) {
        expect(await facade.adminCarrierDetail(context, SO1)).toEqual(
          err({ code: 'access.denied' }),
        );
      }
      expect(unitOfWork.units).toEqual([]);
    });

    it('answers null for a carrier status shaped like a formula, and refuses a bad id', async () => {
      book(market, SO1, { carrierStatus: '=1+1' });
      const answer = await facade.adminCarrierDetail(admin, SO1);
      expect(answer.ok && answer.value?.carrierStatus).toBeNull();
      expect(
        await facade.adminCarrierDetail(admin, 'nope' as unknown as Id<'SellerOrder'>),
      ).toEqual(err({ code: 'validation.failed' }));
    });

    it('answers no tracking link when the stored one is not a plain https link', async () => {
      book(market, SO1);
      const row = bookings.rows.get(`${market.marketId}|${SO1}`)!;
      bookings.rows.set(`${market.marketId}|${SO1}`, {
        ...row,
        trackingUrl: 'http://track.example/x',
      });
      const answer = await facade.adminCarrierDetail(admin, SO1);
      expect(answer.ok && answer.value?.trackingUrl).toBeNull();
    });

    it('answers shipping.unavailable when the read unit fails', async () => {
      unitOfWork.run = <T, E>(): Promise<Result<T, E>> =>
        Promise.resolve(err({ code: 'unit.failed' }) as unknown as Result<T, E>);
      expect(await facade.adminCarrierDetail(admin, SO1)).toEqual(
        err({ code: 'shipping.unavailable' }),
      );
    });
  },
);
