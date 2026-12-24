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
import { FakeStoreSchedules } from '../../../../test/support/ordering-fakes';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { ORDERING_SELLER_ORDER_VIEW } from '../contracts/permissions';
import type { StoreSchedule } from '../../sellers';
import type { SettingsFacade } from '../../settings';
import type { AcceptanceRules } from '../domain/acceptance';
import type { WaitingOrdersOfMethod } from '../domain/waiting-orders';
import { SellerViewWaitingOrders } from './use-cases/seller-view-waiting-orders.use-case';

// What makes the seller panel ring (panel sound, phase 1): the key and the session's own seller,
// the business hours of the seller's zone for scheduled and pickup orders, the reminder time, and
// a failed read that is never "nothing waits".

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0xa3);
const at = (text: string) => Temporal.Instant.from(text);
// Monday 23 Nov 2026, 08:30 in Auckland (UTC+13): half an hour before opening there, although it
// is still Sunday in UTC and long before opening in Brisbane.
const BEFORE_OPENING = at('2026-11-22T19:30:00Z');
const OPEN = at('2026-11-22T20:00:00Z');
const RULES: AcceptanceRules = {
  enabled: true,
  fastMinutes: 30,
  businessMinutes: 120,
  fastTargetMinutes: 10,
  businessTargetMinutes: 60,
  businessHours: { days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' },
  readyGraceHours: 24,
  reminderMinutes: 10,
  storeHoursEnabled: false,
};
const group = (
  method: WaitingOrdersOfMethod['method'],
  count: number,
  acceptBy: string | null,
  paidAt: string,
): WaitingOrdersOfMethod => ({
  method,
  count,
  nearestAcceptBy: acceptBy === null ? null : at(acceptBy),
  newestPaidAt: at(paidAt),
});
const FAST = group('same_day', 2, '2026-11-22T20:20:00Z', '2026-11-22T19:29:00Z');
const PICKUP = group('pickup', 1, '2026-11-22T20:10:00Z', '2026-11-22T19:20:00Z');

describe.each(TEST_MARKETS)('the waiting orders of a seller in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let groups: readonly WaitingOrdersOfMethod[];
  let rules: AcceptanceRules | null;
  let clock: FixedClock;
  let reads: Id<'Seller'>[];
  let zoneReads: number;
  let outsideHours: boolean;
  let declared: AccessDeclaration[];
  let broken: 'store' | 'zone' | null;
  let schedules: FakeStoreSchedules;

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
  const view = (context = actor('seller')) =>
    new SellerViewWaitingOrders(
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
          ofSeller: (_market, sellerId) => {
            reads.push(sellerId);
            return broken === 'store' ? Promise.reject(new Error('down')) : Promise.resolve(groups);
          },
          counterOf: () => Promise.reject(new Error('not read here')),
        },
        policy: { acceptanceRules: () => Promise.resolve(rules) },
        settings: {
          orderAlerts: () =>
            Promise.resolve({ outsideHours } as Awaited<ReturnType<SettingsFacade['orderAlerts']>>),
        },
        zones: {
          zoneOf: () => {
            zoneReads += 1;
            return broken === 'zone'
              ? Promise.reject(new Error('down'))
              : Promise.resolve('Pacific/Auckland');
          },
        },
        storeSchedules: schedules,
        clock,
      },
    ).execute(context, {});

  beforeEach(() => {
    groups = [];
    rules = RULES;
    clock = new FixedClock(BEFORE_OPENING);
    reads = [];
    zoneReads = 0;
    outsideHours = false;
    declared = [];
    broken = null;
    schedules = new FakeStoreSchedules();
  });

  it('answers nothing waiting, without asking for the zone', async () => {
    expect(await view()).toEqual(
      ok({
        manual: true,
        waiting: 0,
        repeating: 0,
        nearestAcceptBy: null,
        remindFrom: null,
        newestPaidAt: null,
        now: BEFORE_OPENING,
      }),
    );
    expect(zoneReads).toBe(0);
    expect(declared).toEqual([
      expect.objectContaining({
        rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
        whenSellerNotApproved: 'deny',
      }),
    ]);
  });

  it('counts a pickup but repeats only the fast orders before the seller opens', async () => {
    groups = [FAST, PICKUP];
    expect(await view()).toEqual(
      ok({
        manual: true,
        waiting: 3,
        repeating: 2,
        nearestAcceptBy: PICKUP.nearestAcceptBy,
        remindFrom: at('2026-11-22T20:10:00Z'),
        newestPaidAt: FAST.newestPaidAt,
        now: BEFORE_OPENING,
      }),
    );
  });

  it("repeats scheduled and pickup orders from the seller's own opening time", async () => {
    groups = [PICKUP, group('scheduled', 4, null, '2026-11-22T19:25:00Z')];
    expect(await view()).toMatchObject({ value: { waiting: 5, repeating: 0, remindFrom: null } });
    clock = new FixedClock(OPEN);
    expect(await view()).toMatchObject({
      value: { waiting: 5, repeating: 5, remindFrom: at('2026-11-22T20:00:00Z') },
    });
  });

  it('repeats them at any hour, without asking for the zone, where the platform chose so', async () => {
    groups = [PICKUP];
    outsideHours = true;
    expect(await view()).toMatchObject({
      value: { waiting: 1, repeating: 1, remindFrom: at('2026-11-22T20:00:00Z') },
    });
    expect(zoneReads).toBe(0);
  });

  describe("with the stores' own hours on (ADR-0064)", () => {
    /** A store open every day from 08:00 to 12:00 in Auckland. */
    const STORE: StoreSchedule = {
      zone: 'Pacific/Auckland',
      weekOf: 'store',
      week: [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
        startDay,
        startMinute: 480,
        lengthMinutes: 240,
      })),
      specialDays: [],
      closedDays: null,
      shortStatus: null,
      version: 1,
    };
    beforeEach(() => {
      rules = { ...RULES, storeHoursEnabled: true };
      groups = [PICKUP];
      schedules.schedules.set(SELLER, STORE);
    });

    it('repeats a pickup while the store itself is open', async () => {
      expect(await view()).toMatchObject({ value: { repeating: 1 } });
      clock = new FixedClock(at('2026-11-22T23:30:00Z')); // 12:30 there, inside the Market's hours
      expect(await view()).toMatchObject({ value: { waiting: 1, repeating: 0 } });
      expect(schedules.calls).toEqual([[SELLER], [SELLER]]);
      expect(zoneReads).toBe(0);
    });

    it('keeps quiet while the store is paused', async () => {
      const startsAt = BEFORE_OPENING.subtract({ minutes: 5 });
      schedules.schedules.set(SELLER, {
        ...STORE,
        shortStatus: { kind: 'paused', startsAt, until: OPEN },
      });
      expect(await view()).toMatchObject({ value: { waiting: 1, repeating: 0 } });
    });

    it('asks for no schedule while only fast orders wait', async () => {
      groups = [FAST];
      expect(await view()).toMatchObject({ value: { repeating: 2 } });
      expect(schedules.calls).toEqual([]);
    });

    it("rings on the Market's hours for a seller without an approved file", async () => {
      schedules.schedules.set(SELLER, 'no-approved-seller');
      expect(await view()).toMatchObject({ value: { repeating: 0 } });
      clock = new FixedClock(OPEN);
      expect(await view()).toMatchObject({ value: { repeating: 1 } });
    });

    it('is unavailable when the hours cannot be read', async () => {
      schedules.schedules.set(SELLER, 'unreadable');
      expect(await view()).toEqual(err({ code: 'access.unavailable' }));
    });
  });

  it('has no reminder time when the Market switched it off, and says when acceptance is automatic', async () => {
    groups = [FAST];
    rules = { ...RULES, enabled: false, reminderMinutes: 0 };
    expect(await view()).toMatchObject({ value: { manual: false, waiting: 2, remindFrom: null } });
    expect(zoneReads).toBe(0);
  });

  it("reads the session's own seller only, and refuses a customer and an admin", async () => {
    const other = id<'Seller'>(0xb3);
    await view(actor('seller', other));
    expect(reads).toEqual([other]);
    expect(await view(actor('customer'))).toEqual(err({ code: 'access.denied' }));
    expect(await view(actor('admin'))).toEqual(err({ code: 'access.denied' }));
    expect(reads).toEqual([other]);
  });

  it.each(['settings', 'store', 'zone'] as const)(
    'is unavailable, never empty, when the %s cannot be read',
    async (part) => {
      groups = [PICKUP];
      if (part === 'settings') rules = null;
      else broken = part;
      expect(await view()).toEqual(err({ code: 'access.unavailable' }));
    },
  );
});
