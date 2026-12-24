import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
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
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MEMBERSHIPS_AUDIT_ACTIONS } from '../domain/audit';
import { parseAssistantSeller, type AssistantSellerEntitlement } from '../domain/entitlements';
import { SELLER_PLAN_CODES, SELLER_PLANS } from '../domain/plans';
import { parseReason } from '../domain/reason';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import { MembershipsFacadeImplementation } from '../presentation/memberships.facade';
import type { MembershipsDependencies } from './memberships-dependencies';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { ChangePlanEntitlement } from './use-cases/change-plan-entitlement.use-case';
import { ChangeSellerPlan } from './use-cases/change-seller-plan.use-case';
import { EndOverride } from './use-cases/end-override.use-case';
import { GrantOverride } from './use-cases/grant-override.use-case';
import { ListOpenOverrides } from './use-cases/list-open-overrides.use-case';
import { ReadOwnEntitlements } from './use-cases/read-own-entitlements.use-case';
import { ReadSellerEntitlements } from './use-cases/read-seller-entitlements.use-case';
import { ViewPlans } from './use-cases/view-plans.use-case';
import { ViewSellerMembership } from './use-cases/view-seller-membership.use-case';

// Membership M1 in memory on both Market fixtures (seller assistant build phase M): a senior admin
// sets what a plan gives with a fresh two-step code, puts a seller on a plan with a reason, gives a
// pilot seller an override until an end date and ends it early; a stale version, an acting-as
// session and a non-admin are refused; the single entitlement answer prefers an open override,
// then the seller's plan, and fails closed (default plan, no assistant).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-07T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const UNKNOWN_SELLER = id<'Seller'>(0x5f);

const PRO_VALUE: AssistantSellerEntitlement = {
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list', 'bulk-edit', 'today'],
  dailySpendCapMicroUsd: 500_000,
};
/** The photo studio defaults of owner decision Q10 (no row yet). */
const PHOTO_DEFAULTS = {
  starter: { cutoutMode: 'manual', cutoutsPerMonth: 30, whenLimitReached: 'no-cutout' },
  pro: { cutoutMode: 'automatic', cutoutsPerMonth: 300, whenLimitReached: 'no-cutout' },
  business: { cutoutMode: 'automatic', cutoutsPerMonth: 1500, whenLimitReached: 'no-cutout' },
} as const;
const STARTER_PHOTO = { value: PHOTO_DEFAULTS.starter, source: { kind: 'plan' } } as const;

const PILOT_VALUE: AssistantSellerEntitlement = {
  ...PRO_VALUE,
  messagesPerMonth: 1500,
  rowsPerFile: 2000,
  features: ['price-list', 'bulk-edit', 'today', 'photo-pdf'],
  dailySpendCapMicroUsd: 1_000_000,
};

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = MEMBERSHIPS_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!definition.actors.includes(context.actor.kind)) throw new Error('audit: actor');
    for (const [fields, values] of [
      [definition.before, entry.before],
      [definition.after, entry.after],
    ] as const) {
      if (fields === null) continue;
      const checked = encodeAuditFields(fields, values, { isKnownPermissionKey: () => false });
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe('the plan registry and the value shapes', () => {
  it('lists Starter (default), Pro and Business, and the codes in the same order', () => {
    expect(SELLER_PLANS.map((p) => p.code)).toEqual([...SELLER_PLAN_CODES]);
    expect(SELLER_PLANS.filter((p) => p.isDefault).map((p) => p.code)).toEqual(['starter']);
  });

  it('parses a whole assistant.seller value and puts the features in registry order', () => {
    expect(parseAssistantSeller({ ...PRO_VALUE, features: ['today', 'price-list'] })).toEqual({
      ok: true,
      value: { ...PRO_VALUE, features: ['price-list', 'today'] },
    });
  });

  it.each([
    ['not an object', [], [{ path: 'value', code: 'type' }]],
    [
      'an unknown field',
      { ...PRO_VALUE, extra: 1 },
      [{ path: 'value.extra', code: 'unknown-field' }],
    ],
    [
      'a missing field',
      { ...PRO_VALUE, enabled: undefined },
      [{ path: 'value.enabled', code: 'type' }],
    ],
    [
      'a fraction',
      { ...PRO_VALUE, messagesPerMonth: 1.5 },
      [{ path: 'value.messagesPerMonth', code: 'type' }],
    ],
    [
      'a negative count',
      { ...PRO_VALUE, filesPerMonth: -1 },
      [{ path: 'value.filesPerMonth', code: 'range' }],
    ],
    [
      'more than 2,000 rows',
      { ...PRO_VALUE, rowsPerFile: 2001 },
      [{ path: 'value.rowsPerFile', code: 'range' }],
    ],
    [
      'a cap above 100 USD',
      { ...PRO_VALUE, dailySpendCapMicroUsd: 100_000_001 },
      [{ path: 'value.dailySpendCapMicroUsd', code: 'range' }],
    ],
    [
      'an unknown feature',
      { ...PRO_VALUE, features: ['chat'] },
      [{ path: 'value.features', code: 'value' }],
    ],
    [
      'a repeated feature',
      { ...PRO_VALUE, features: ['today', 'today'] },
      [{ path: 'value.features', code: 'value' }],
    ],
  ])('refuses %s', (_name, raw, issues) => {
    expect(parseAssistantSeller(raw)).toEqual({ ok: false, issues });
  });

  it('takes a reason of 1 to 500 trimmed characters without control or bidi marks', () => {
    expect(parseReason('  Pilot seller, assistant phase 0+1 ')).toBe(
      'Pilot seller, assistant phase 0+1',
    );
    expect(parseReason('فروشندهٔ آزمایشی')).toBe('فروشندهٔ آزمایشی');
    expect(parseReason('   ')).toBeNull();
    expect(parseReason('x'.repeat(501))).toBeNull();
    expect(parseReason('a‮b')).toBeNull();
    expect(parseReason(5)).toBeNull();
  });
});

describe.each([['AU'], ['ZZ']] as const)('membership M1 in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const as = (
    population: 'admin' | 'seller' | 'customer' = 'admin',
    sellerId: Id<'Seller'> = SELLER,
    on = market,
  ) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? sellerId : null,
      }),
      `memb-${population}-abcd`,
    );
  const admin = () => as('admin');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const system = (on = market) => testCallContext(on, 'system', 'memb-system-abcd');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let store: InMemoryMemberships;
  let audit: RecordingAudit;
  let proofLeft: boolean;
  let spent: string[];
  let sellersDown: boolean;
  let deps: MembershipsDependencies;

  const stepUp: StepUpProofConsumer = {
    consume: (_context, actionKey) => {
      if (!proofLeft) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
      spent.push(actionKey);
      return Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 }));
    },
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    store = new InMemoryMemberships();
    audit = new RecordingAudit();
    proofLeft = true;
    spent = [];
    sellersDown = false;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: store,
      planBuilder: new InMemoryPlanBuilder(),
      marketFacts: new ConfigMarketFacts(markets),
      sellers: {
        storeNames: (_context, ids) =>
          Promise.resolve(
            sellersDown
              ? 'unavailable'
              : new Map(
                  ids.map((s) => [
                    s,
                    s === SELLER ? 'Halal Corner' : s === OTHER_SELLER ? 'Kebab House' : null,
                  ]),
                ),
          ),
      },
      audit,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const viewPlans = (context = admin()) => new ViewPlans(gate, deps).execute(context, {});
  const setPlan = (
    plan: unknown,
    expectedVersion: unknown,
    value: unknown = PRO_VALUE,
    context = admin(),
  ) =>
    new ChangePlanEntitlement(gate, deps).execute(context, {
      plan,
      entitlementKey: 'assistant.seller',
      expectedVersion,
      value,
    });
  const putOnPlan = (
    plan: unknown,
    expectedVersion: unknown,
    sellerId: unknown = SELLER,
    reason: unknown = 'Pilot seller for the assistant',
    context = admin(),
  ) =>
    new ChangeSellerPlan(gate, deps).execute(context, { sellerId, plan, expectedVersion, reason });
  const grant = (input: Record<string, unknown> = {}, context = admin()) =>
    new GrantOverride(gate, deps).execute(context, {
      sellerId: SELLER,
      entitlementKey: 'assistant.seller',
      value: PILOT_VALUE,
      endsAt: T0.add({ hours: 24 * 30 }).toString(),
      reason: 'Pilot seller, assistant phases 0 and 1',
      ...input,
    });
  const endIt = (overrideId: unknown, expectedVersion: unknown = 1, context = admin()) =>
    new EndOverride(gate, deps).execute(context, { overrideId, expectedVersion });
  const viewSeller = (sellerId: unknown = SELLER, context = admin()) =>
    new ViewSellerMembership(gate, deps).execute(context, { sellerId });
  const facade = () =>
    new MembershipsFacadeImplementation(
      new ReadOwnEntitlements(gate, deps),
      new ReadSellerEntitlements(gate, deps),
    );

  describe('plans', () => {
    it('lists every registry plan with no entitlement (off, version 0) before any change', async () => {
      const view = await viewPlans();
      expect(view.ok && view.value.plans.map((p) => [p.code, p.entitlements])).toEqual(
        SELLER_PLANS.map((p) => [
          p.code,
          [
            {
              entitlementKey: 'assistant.seller',
              value: null,
              isDefault: false,
              version: 0,
              updatedAt: null,
              updatedBy: null,
            },
            {
              entitlementKey: 'catalog.photo-studio',
              value: PHOTO_DEFAULTS[p.code],
              isDefault: true,
              version: 0,
              updatedAt: null,
              updatedBy: null,
            },
          ],
        ]),
      );
    });

    it('sets a plan from version 0 with a fresh code, audits it, then changes it at version 1', async () => {
      const first = await setPlan('pro', 0);
      expect(first).toEqual({
        ok: true,
        value: {
          entitlementKey: 'assistant.seller',
          value: PRO_VALUE,
          isDefault: false,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        },
      });
      expect(spent).toEqual(['memberships.plan.change']);
      const second = await setPlan('pro', 1, { ...PRO_VALUE, messagesPerMonth: 400 });
      expect(second.ok && second.value.version).toBe(2);
      expect(audit.rows.map((r) => [r.action, r.before, r.after])).toEqual([
        [
          'memberships.plan-entitlement.changed',
          {
            enabled: null,
            messagesPerMonth: null,
            filesPerMonth: null,
            rowsPerFile: null,
            dailySpendCapMicroUsd: null,
          },
          { plan: 'pro', entitlementKey: 'assistant.seller', ...PRO_VALUE, version: 1 },
        ],
        [
          'memberships.plan-entitlement.changed',
          {
            enabled: true,
            messagesPerMonth: 300,
            filesPerMonth: 20,
            rowsPerFile: 500,
            dailySpendCapMicroUsd: 500_000,
          },
          {
            plan: 'pro',
            entitlementKey: 'assistant.seller',
            ...PRO_VALUE,
            messagesPerMonth: 400,
            version: 2,
          },
        ],
      ]);
      const view = await viewPlans();
      expect(
        view.ok && view.value.plans.find((p) => p.code === 'pro')!.entitlements[0],
      ).toMatchObject({
        value: { messagesPerMonth: 400 },
        version: 2,
      });
    });

    it('refuses a stale version without spending a code', async () => {
      await setPlan('pro', 0);
      spent.length = 0;
      expect(await setPlan('pro', 0)).toEqual(err({ code: 'memberships.conflict' }));
      expect(await setPlan('business', 1)).toEqual(err({ code: 'memberships.conflict' }));
      expect(spent).toEqual([]);
    });

    it('refuses without a fresh two-step code and writes nothing', async () => {
      proofLeft = false;
      expect(await setPlan('pro', 0)).toEqual(
        err({ code: 'second-factor.required', actionKey: 'memberships.plan.change' }),
      );
      expect(store.plans).toEqual([]);
      expect(audit.rows).toEqual([]);
    });

    it('refuses an unknown plan, key or version and a bad value, all at once', async () => {
      const result = await new ChangePlanEntitlement(gate, deps).execute(admin(), {
        plan: 'gold',
        entitlementKey: 'assistant.buyer',
        expectedVersion: -1,
        value: PRO_VALUE,
      });
      expect(result).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'plan', code: 'value' },
            { path: 'entitlementKey', code: 'value' },
            { path: 'expectedVersion', code: 'type' },
          ],
        }),
      );
      expect(await setPlan('pro', 0, { ...PRO_VALUE, rowsPerFile: 5000 })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'value.rowsPerFile', code: 'range' }] }),
      );
    });

    it('refuses a seller, a customer and an admin acting as a seller', async () => {
      expect(await setPlan('pro', 0, PRO_VALUE, as('seller'))).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await setPlan('pro', 0, PRO_VALUE, as('customer'))).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await setPlan('pro', 0, PRO_VALUE, actingAs(admin()))).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(spent).toEqual([]);
    });

    it("never shows another Market's plan values", async () => {
      await setPlan('pro', 0);
      const view = await viewPlans(as('admin', SELLER, other));
      expect(view.ok && view.value.plans.every((p) => p.entitlements[0]!.version === 0)).toBe(true);
    });
  });

  describe("a seller's plan", () => {
    it('starts on the default plan with version 0 and moves to Pro with a reason and a code', async () => {
      const before = await viewSeller();
      expect(before.ok && before.value).toMatchObject({
        storeName: 'Halal Corner',
        plan: 'starter',
        planVersion: 0,
        planReason: null,
      });
      const moved = await putOnPlan('pro', 0);
      expect(moved.ok && moved.value).toMatchObject({
        plan: 'pro',
        planVersion: 1,
        planReason: 'Pilot seller for the assistant',
        planChangedAt: T0,
        planChangedBy: ADMIN,
      });
      expect(spent).toEqual(['memberships.plan.change']);
      expect(audit.rows.map((r) => [r.action, r.targetId, r.before, r.after])).toEqual([
        [
          'memberships.seller-plan.changed',
          SELLER,
          { plan: 'starter' },
          { plan: 'pro', version: 1 },
        ],
      ]);
      const back = await putOnPlan('starter', 1, SELLER, 'Pilot over');
      expect(back.ok && back.value).toMatchObject({ plan: 'starter', planVersion: 2 });
    });

    it('refuses the plan the seller is already on, a stale version and an unknown seller', async () => {
      expect(await putOnPlan('starter', 0)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'plan', code: 'unchanged' }] }),
      );
      await putOnPlan('pro', 0);
      expect(await putOnPlan('business', 0)).toEqual(err({ code: 'memberships.conflict' }));
      expect(await putOnPlan('pro', 0, UNKNOWN_SELLER)).toEqual(
        err({ code: 'memberships.not-found' }),
      );
      expect(await viewSeller(UNKNOWN_SELLER)).toEqual(err({ code: 'memberships.not-found' }));
    });

    it('refuses without a reason, and answers unavailable while sellers is down', async () => {
      expect(await putOnPlan('pro', 0, SELLER, ' ')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] }),
      );
      sellersDown = true;
      expect(await putOnPlan('pro', 0)).toEqual(err({ code: 'memberships.unavailable' }));
      expect(store.sellerPlans).toEqual([]);
    });
  });

  describe('overrides', () => {
    it('gives a pilot seller the assistant until the end date, one open override at a time', async () => {
      const granted = await grant();
      expect(granted.ok && granted.value).toMatchObject({
        sellerId: SELLER,
        storeName: 'Halal Corner',
        entitlementKey: 'assistant.seller',
        value: PILOT_VALUE,
        endsAt: T0.add({ hours: 720 }),
        endedAt: null,
        version: 1,
      });
      expect(spent).toEqual(['memberships.plan.change']);
      expect(audit.rows.map((r) => r.action)).toEqual(['memberships.override.granted']);
      expect(await grant()).toEqual(err({ code: 'memberships.override-open' }));
      // Another seller may get one.
      expect((await grant({ sellerId: OTHER_SELLER })).ok).toBe(true);
      const list = await new ListOpenOverrides(gate, deps).execute(admin(), {});
      expect(list.ok && list.value.map((o) => o.storeName)).toEqual([
        'Halal Corner',
        'Kebab House',
      ]);
    });

    it.each([
      ['in the past', T0.subtract({ hours: 1 }).toString()],
      ['under an hour ahead', T0.add({ minutes: 59 }).toString()],
      ['more than 366 days ahead', T0.add({ hours: 24 * 367 }).toString()],
      ['not an instant', '2027-01-01'],
    ])('refuses an end date %s', async (_name, endsAt) => {
      expect(await grant({ endsAt })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'endsAt', code: 'value' }] }),
      );
    });

    it('ends an override early without a code; a second end is refused', async () => {
      const granted = await grant();
      if (!granted.ok) throw new Error('grant');
      spent.length = 0;
      clock.set(T0.add({ hours: 2 }));
      const ended = await endIt(granted.value.id);
      expect(ended.ok && ended.value).toMatchObject({ endedAt: T0.add({ hours: 2 }), version: 2 });
      expect(spent).toEqual([]);
      expect(audit.rows.map((r) => r.action)).toEqual([
        'memberships.override.granted',
        'memberships.override.ended',
      ]);
      expect(await endIt(granted.value.id, 2)).toEqual(err({ code: 'memberships.override-ended' }));
      expect(await endIt(granted.value.id, 1)).toEqual(err({ code: 'memberships.conflict' }));
      expect(await endIt(id(0x999))).toEqual(err({ code: 'memberships.not-found' }));
      // A new one may be given once the old one has ended.
      expect((await grant()).ok).toBe(true);
    });

    it('refuses to end an override that ran out', async () => {
      const granted = await grant({ endsAt: T0.add({ hours: 2 }).toString() });
      if (!granted.ok) throw new Error('grant');
      clock.set(T0.add({ hours: 3 }));
      expect(await endIt(granted.value.id)).toEqual(err({ code: 'memberships.override-ended' }));
    });
  });

  describe('the single entitlement answer', () => {
    it('is the default plan and no assistant for a seller with nothing set', async () => {
      expect(await facade().ownEntitlements(as('seller'))).toEqual({
        sellerId: SELLER,
        plan: 'starter',
        planRef: null,
        assistantSeller: null,
        photoStudio: STARTER_PHOTO,
      });
    });

    it("follows the seller's plan, and an open override wins until it ends", async () => {
      await setPlan('pro', 0);
      await putOnPlan('pro', 0);
      expect(await facade().ownEntitlements(as('seller'))).toEqual({
        sellerId: SELLER,
        plan: 'pro',
        planRef: null,
        assistantSeller: { value: PRO_VALUE, source: { kind: 'plan' } },
        photoStudio: { value: PHOTO_DEFAULTS.pro, source: { kind: 'plan' } },
      });
      const endsAt = T0.add({ hours: 48 });
      await grant({ endsAt: endsAt.toString() });
      expect(await facade().sellerEntitlements(system(), SELLER)).toEqual({
        sellerId: SELLER,
        plan: 'pro',
        planRef: null,
        assistantSeller: { value: PILOT_VALUE, source: { kind: 'override', endsAt } },
        photoStudio: { value: PHOTO_DEFAULTS.pro, source: { kind: 'plan' } },
      });
      clock.set(endsAt);
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller).toEqual({
        value: PRO_VALUE,
        source: { kind: 'plan' },
      });
    });

    it('gives a Starter seller the assistant only through an override (the pilot)', async () => {
      await setPlan('pro', 0);
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller).toBeNull();
      await grant();
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller?.source.kind).toBe(
        'override',
      );
      // Another seller of the same Market still has nothing.
      expect(
        (await facade().ownEntitlements(as('seller', OTHER_SELLER)))?.assistantSeller,
      ).toBeNull();
    });

    it('reads enabled: false, an unparsable stored value and another Market as no assistant', async () => {
      await setPlan('starter', 0, { ...PRO_VALUE, enabled: false });
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller).toBeNull();
      store.plans[0] = { ...store.plans[0]!, value: { enabled: true } };
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller).toBeNull();
      await grant();
      expect(
        (await facade().ownEntitlements(as('seller', SELLER, other)))?.assistantSeller,
      ).toBeNull();
    });

    it('fails closed when the store cannot be read', async () => {
      await setPlan('starter', 0);
      store.broken = true;
      expect(await facade().ownEntitlements(as('seller'))).toEqual({
        sellerId: SELLER,
        plan: 'starter',
        planRef: null,
        assistantSeller: null,
        photoStudio: null,
      });
      expect(await facade().sellerEntitlements(system(), SELLER)).toEqual({
        sellerId: SELLER,
        plan: 'starter',
        planRef: null,
        assistantSeller: null,
        photoStudio: null,
      });
    });

    it('answers null to an admin or a customer, and the empty answer to a request actor asking for a seller', async () => {
      await setPlan('starter', 0);
      expect(await facade().ownEntitlements(admin())).toBeNull();
      expect(await facade().ownEntitlements(as('customer'))).toBeNull();
      // sellerEntitlements is for the system actor only.
      expect(await facade().sellerEntitlements(as('seller'), SELLER)).toEqual({
        sellerId: SELLER,
        plan: 'starter',
        planRef: null,
        assistantSeller: null,
        photoStudio: null,
      });
    });
  });

  describe('the photo studio entitlement (catalog.photo-studio, phase 2d)', () => {
    const photoValue = (overrides: Record<string, unknown> = {}) => ({
      cutoutMode: 'automatic',
      cutoutsPerMonth: 500,
      whenLimitReached: 'no-cutout',
      ...overrides,
    });
    const setPhoto = (plan: string, expectedVersion: number, value: unknown = photoValue()) =>
      new ChangePlanEntitlement(gate, deps).execute(admin(), {
        plan,
        entitlementKey: 'catalog.photo-studio',
        expectedVersion,
        value,
      });

    it('changes a plan from its default at version 0, audited with the default as before', async () => {
      const set = await setPhoto('starter', 0);
      expect(set).toEqual({
        ok: true,
        value: {
          entitlementKey: 'catalog.photo-studio',
          value: photoValue(),
          isDefault: false,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        },
      });
      expect(spent).toEqual(['memberships.plan.change']);
      expect(audit.rows.map((r) => [r.action, r.before, r.after])).toEqual([
        [
          'memberships.plan-photo-studio.changed',
          { cutoutMode: 'manual', cutoutsPerMonth: 30, whenLimitReached: 'no-cutout' },
          { plan: 'starter', ...photoValue(), version: 1 },
        ],
      ]);
      expect((await facade().ownEntitlements(as('seller')))?.photoStudio).toEqual({
        value: photoValue(),
        source: { kind: 'plan' },
      });
      // The assistant of the plan is untouched (still off).
      expect((await facade().ownEntitlements(as('seller')))?.assistantSeller).toBeNull();
    });

    it('refuses a bad value: unknown mode, a count out of range, another limit rule, extra fields', async () => {
      const refused = await setPhoto('pro', 0, {
        cutoutMode: 'always',
        cutoutsPerMonth: 100_001,
        whenLimitReached: 'manual',
        extra: true,
      });
      expect(refused).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'value.extra', code: 'unknown-field' },
            { path: 'value.cutoutMode', code: 'value' },
            { path: 'value.cutoutsPerMonth', code: 'range' },
            { path: 'value.whenLimitReached', code: 'value' },
          ],
        },
      });
      expect(spent).toEqual([]);
      // An assistant value under the photo studio key is refused too.
      expect((await setPhoto('pro', 0, PRO_VALUE)).ok).toBe(false);
    });

    it('gives one seller its own photo studio through an override, apart from the assistant', async () => {
      const endsAt = T0.add({ hours: 24 });
      const granted = await new GrantOverride(gate, deps).execute(admin(), {
        sellerId: SELLER,
        entitlementKey: 'catalog.photo-studio',
        value: photoValue({ cutoutMode: 'off', cutoutsPerMonth: 0 }),
        endsAt: endsAt.toString(),
        reason: 'Photo abuse paused',
      });
      expect(granted.ok).toBe(true);
      expect(audit.rows.at(-1)).toMatchObject({
        action: 'memberships.photo-studio-override.granted',
        after: { sellerId: SELLER, cutoutMode: 'off', cutoutsPerMonth: 0, endsAt },
      });
      expect((await facade().sellerEntitlements(system(), SELLER)).photoStudio).toEqual({
        value: photoValue({ cutoutMode: 'off', cutoutsPerMonth: 0 }),
        source: { kind: 'override', endsAt },
      });
      // An assistant override of the same seller is still possible (one open per key).
      expect((await grant()).ok).toBe(true);
      clock.set(endsAt);
      expect((await facade().sellerEntitlements(system(), SELLER)).photoStudio).toEqual(
        STARTER_PHOTO,
      );
    });

    it('reads an unparsable stored row as no background removal (fail closed)', async () => {
      await setPhoto('starter', 0);
      const index = store.plans.findIndex((r) => r.entitlementKey === 'catalog.photo-studio');
      store.plans[index] = { ...store.plans[index]!, value: { cutoutMode: 'automatic' } };
      expect((await facade().ownEntitlements(as('seller')))?.photoStudio).toBeNull();
    });
  });
});
