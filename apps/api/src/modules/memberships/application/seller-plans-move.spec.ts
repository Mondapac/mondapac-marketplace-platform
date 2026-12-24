import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellerEntitlements } from '../contracts/memberships.facade';
import { ENTITLEMENT_KEYS } from '../domain/entitlements';
import { SELLER_PLAN_CODES, SELLER_PLANS } from '../domain/plans';
import { plainContent } from '../domain/version-content';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import { facadeOf } from '../../../../test/support/memberships-facade';
import type { MembershipsDependencies } from './memberships-dependencies';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { PurchaseLedger } from './testing/purchase-ledger';
import { ChangePlanEntitlement } from './use-cases/change-plan-entitlement.use-case';
import { SeedSellerPlans } from './use-cases/seed-seller-plans.use-case';

// Moving the three seller plans to the plan builder (ADR-0063 decision 6) changes no seller's
// entitlements: for every combination of a plan row, no row, an override and a broken stored value,
// the facade answers the same before and after the seed (`planRef` is the one addition). Then: what
// the seed writes, that a second run writes nothing, how a change on today's page and a row of an
// older release reach the live version, and plans the registry does not know.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x51);

const ASSISTANT = {
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list'],
  dailySpendCapMicroUsd: 500_000,
};
const PHOTO = { cutoutMode: 'automatic', cutoutsPerMonth: 77, whenLimitReached: 'no-cutout' };

type Stored = 'none' | 'good' | 'broken';
const STORED: readonly Stored[] = ['none', 'good', 'broken'];
const valueOf = (key: string, stored: Stored): unknown =>
  stored === 'broken' ? { cutoutMode: 'magic' } : key === 'assistant.seller' ? ASSISTANT : PHOTO;

describe.each([['AU'], ['ZZ']] as const)('the move of the seller plans in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const system = (on = market) => testCallContext(on, 'system', 'move-system-abcd');
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'move-admin-abcd',
    );

  function world() {
    const clock = new FixedClock(T0);
    const store = new InMemoryMemberships();
    const builder = new InMemoryPlanBuilder();
    const audit: AuditEntry[] = [];
    const deps: MembershipsDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: store,
      planBuilder: builder,
      members: new InMemoryMembers(),
      purchases: new PurchaseLedger(),
      marketFacts: new ConfigMarketFacts(markets),
      sellers: { storeNames: (_c, ids) => Promise.resolve(new Map(ids.map((s) => [s, s]))) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 })),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    const facade = facadeOf(gate, deps);
    return {
      clock,
      store,
      builder,
      audit,
      deps,
      read: (on = market) => facade.sellerEntitlements(system(on), SELLER),
      seed: (on = market) => new SeedSellerPlans(gate, deps).execute(system(on), {}),
      row: (planCode: string, entitlementKey: string, value: unknown, updatedAt = T0) => {
        const index = store.plans.findIndex(
          (r) => r.planCode === planCode && r.entitlementKey === entitlementKey,
        );
        const before = store.plans[index];
        const next = {
          id: before?.id ?? deps.ids.next<'PlanEntitlement'>(),
          marketId: market.marketId,
          planCode,
          entitlementKey,
          value,
          version: (before?.version ?? 0) + 1,
          updatedAt,
          updatedBy: ADMIN,
        };
        if (index === -1) store.plans.push(next);
        else store.plans[index] = next;
      },
      onPlan: (planCode: string) =>
        store.onPlans.push({
          id: id<'SellerPlan'>(0x71),
          marketId: market.marketId,
          sellerId: SELLER,
          planCode,
          version: 1,
          reason: 'Pilot',
          changedAt: T0,
          changedBy: ADMIN,
        }),
      override: (entitlementKey: string, value: unknown) =>
        store.overrides.push({
          id: deps.ids.next<'MembershipOverride'>(),
          marketId: market.marketId,
          sellerId: SELLER,
          entitlementKey,
          value,
          reason: 'Pilot',
          grantedAt: T0,
          grantedBy: ADMIN,
          endsAt: T0.add({ hours: 48 }),
          endedAt: null,
          endedBy: null,
          version: 1,
        }),
    };
  }

  const withoutRef = (answer: SellerEntitlements) => ({ ...answer, planRef: null });

  // Every seller plan row (none, each code, an unknown code) x plan row x override, for both keys.
  const combinations = [null, ...SELLER_PLAN_CODES, 'gone'].flatMap((onPlan) =>
    ENTITLEMENT_KEYS.flatMap((key) =>
      STORED.flatMap((plan) => STORED.map((override) => [onPlan, key, plan, override] as const)),
    ),
  );

  it.each(combinations)(
    'answers the same after it: seller plan %s, %s with plan row %s and override %s',
    async (onPlan, key, planRow, override) => {
      const w = world();
      if (onPlan !== null) w.onPlan(onPlan);
      for (const plan of SELLER_PLAN_CODES) {
        if (planRow !== 'none') w.row(plan, key, valueOf(key, planRow));
      }
      if (override !== 'none') w.override(key, valueOf(key, override));
      const before = await w.read();
      expect(before.planRef).toBeNull();
      expect(await w.seed()).toEqual({ ok: true, value: { seeded: 3, caughtUp: 0 } });
      const after = await w.read();
      expect(withoutRef(after)).toEqual(withoutRef(before));
      const plan = SELLER_PLANS.find((entry) => entry.code === before.plan)!;
      expect(after.planRef).toMatchObject({ key: plan.code, name: plan.name });
    },
  );

  it('makes the program on, in the zone of the Market, with Starter as the default', async () => {
    const w = world();
    w.row('pro', 'assistant.seller', ASSISTANT);
    await w.seed();
    expect(w.builder.programs).toEqual([
      expect.objectContaining({
        marketId: code,
        key: 'seller-plans',
        audience: 'seller',
        status: 'on',
        timeZone: markets.get(market.marketId).timezone,
        createdBy: null,
      }),
    ]);
    expect(w.builder.plans.map((p) => [p.key, p.rank, p.isDefault, p.retiredAt])).toEqual([
      ['starter', 1, true, null],
      ['pro', 2, false, null],
      ['business', 3, false, null],
    ]);
    expect(w.builder.versions.map((v) => [v.number, v.publishedBy])).toEqual([
      [1, null],
      [1, null],
      [1, null],
    ]);
    expect(w.builder.versions[1]!.content.benefits.map((b) => b.key)).toEqual([
      'assistant.seller',
      'catalog.photo-studio',
    ]);
    expect(w.audit.map((entry) => [entry.action, entry.after])).toEqual([
      ['memberships.seller-plans.seeded', { plans: 3 }],
    ]);
    // The other Market still answers from the old tables.
    expect((await w.read(other)).planRef).toBeNull();
  });

  it('writes nothing when it runs again, and is for the system only', async () => {
    const w = world();
    await w.seed();
    w.clock.set(T0.add({ hours: 1 }));
    expect(await w.seed()).toEqual({ ok: true, value: { seeded: 0, caughtUp: 0 } });
    expect(w.builder.versions).toHaveLength(3);
    expect(w.audit).toHaveLength(1);
    expect(await new SeedSellerPlans(gate, w.deps).execute(admin(), {})).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  it("publishes a change on today's page as the next version, at once", async () => {
    const w = world();
    w.onPlan('pro');
    await w.seed();
    w.clock.set(T0.add({ hours: 1 }));
    const change = (expectedVersion: number, value: unknown) =>
      new ChangePlanEntitlement(gate, w.deps).execute(admin(), {
        plan: 'pro',
        entitlementKey: 'catalog.photo-studio',
        expectedVersion,
        value,
      });
    expect(await change(0, PHOTO)).toMatchObject({ ok: true, value: { version: 1 } });
    expect((await w.read()).photoStudio?.value).toEqual(PHOTO);
    const pro = w.builder.plans.find((p) => p.key === 'pro')!;
    const versions = w.builder.versions.filter((v) => v.planId === pro.id);
    expect(versions.map((v) => [v.number, v.publishedBy])).toEqual([
      [1, null],
      [2, ADMIN],
    ]);
    // The first version still says what it said.
    expect(versions[0]!.content.benefits[0]!.value).toMatchObject({ cutoutsPerMonth: 300 });
    expect(pro.version).toBe(2);
    // Nothing is left for the hourly run.
    expect(await w.seed()).toEqual({ ok: true, value: { seeded: 0, caughtUp: 0 } });
    // The offers of the live version go on in the next one.
    const offer = { kind: 'invite', price: null, months: 1, trialDays: 0, capacity: null } as const;
    const index = w.builder.versions.findIndex((v) => v.id === versions[1]!.id);
    w.builder.versions[index] = { ...versions[1]!, offers: [offer] };
    expect(await change(1, { ...PHOTO, cutoutsPerMonth: 78 })).toMatchObject({ ok: true });
    expect(w.builder.versions.at(-1)).toMatchObject({ number: 3, offers: [offer] });
  });

  it('publishes what an older release wrote since, once, and only when it differs', async () => {
    const w = world();
    w.row('starter', 'catalog.photo-studio', PHOTO);
    await w.seed();
    const later = T0.add({ minutes: 30 });
    // The same value written again, with its keys in another order: no new version.
    w.row(
      'starter',
      'catalog.photo-studio',
      Object.fromEntries(Object.entries(PHOTO).reverse()),
      later,
    );
    w.clock.set(T0.add({ hours: 1 }));
    expect(await w.seed()).toEqual({ ok: true, value: { seeded: 0, caughtUp: 0 } });
    w.row('starter', 'catalog.photo-studio', { ...PHOTO, cutoutsPerMonth: 5 }, later);
    w.row('starter', 'assistant.seller', ASSISTANT, later);
    expect(await w.seed()).toEqual({ ok: true, value: { seeded: 0, caughtUp: 1 } });
    expect(await w.read()).toMatchObject({
      assistantSeller: { value: ASSISTANT },
      photoStudio: { value: { cutoutsPerMonth: 5 } },
    });
    expect(w.audit.at(-1)).toMatchObject({
      action: 'memberships.plan-version.caught-up',
      after: { plan: 'starter', number: 2 },
    });
    expect(await w.seed()).toEqual({ ok: true, value: { seeded: 0, caughtUp: 0 } });
  });

  it('answers a fourth plan by its own version, and a plan never published as the default', async () => {
    const w = world();
    await w.seed();
    const planId = w.deps.ids.next<'MembershipPlan'>();
    const program = w.builder.programs[0]!;
    await w.builder.addPlan(market, {
      id: planId,
      programId: program.id,
      key: 'wholesale',
      rank: 4,
      isDefault: false,
      retiredAt: null,
      version: 1,
      createdAt: T0,
      createdBy: ADMIN,
    });
    w.onPlan('wholesale');
    expect((await w.read()).planRef?.key).toBe('starter');
    await w.builder.addPublishedVersion(market, {
      id: w.deps.ids.next<'MembershipPlanVersion'>(),
      planId,
      number: 1,
      content: plainContent('Wholesale', [{ key: 'assistant.seller', value: ASSISTANT }]),
      publishedAt: T0,
      publishedBy: ADMIN,
      offers: [],
      reason: null,
      appliesToMembers: false,
    });
    expect(await w.read()).toEqual({
      sellerId: SELLER,
      plan: 'starter',
      planRef: { id: planId, key: 'wholesale', name: 'Wholesale' },
      assistantSeller: { value: ASSISTANT, source: { kind: 'plan' } },
      // Not in the plan: nothing, never another plan's value.
      photoStudio: null,
    });
  });
});
