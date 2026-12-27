import { parseId, Temporal } from '@mondapac/shared-kernel';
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
import { MEMBERSHIPS_PLAN_DRAFT, MEMBERSHIPS_PLAN_VIEW } from '../contracts/permissions';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import type { MembershipsDependencies } from './memberships-dependencies';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { PurchaseLedger } from './testing/purchase-ledger';
import { CreatePlan } from './use-cases/create-plan.use-case';
import { CreateProgram } from './use-cases/create-program.use-case';
import { ListPrograms } from './use-cases/list-programs.use-case';
import { SavePlanDraft } from './use-cases/save-plan-draft.use-case';
import { SeedSellerPlans } from './use-cases/seed-seller-plans.use-case';
import { ViewPlanLibrary } from './use-cases/view-plan-library.use-case';
import { ViewProgram } from './use-cases/view-program.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The admin side of the plan builder (ADR-0063) in both Market fixtures: a new program is off, a new
// plan starts with a draft (empty or a copy), a draft is saved at the revision the admin saw, and
// nothing here changes what a member has or asks for a two-step code.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);

describe.each([['AU'], ['ZZ']] as const)('the plan builder in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const config = markets.get(market.marketId);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const as = (population: 'admin' | 'seller' = 'admin', on = market) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `plan-${population}-abcd`,
    );
  const actingAs = () => {
    const context = as();
    return {
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
  };

  let builder: InMemoryPlanBuilder;
  let audit: AuditEntry[];
  let deps: MembershipsDependencies;
  beforeEach(() => {
    const clock = new FixedClock(T0);
    builder = new InMemoryPlanBuilder();
    audit = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: new InMemoryMemberships(),
      planBuilder: builder,
      members: new InMemoryMembers(),
      purchases: new PurchaseLedger(),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      liveAdmin: { holds: () => Promise.reject(new Error('no page preview is read here')) },
      stepUp: { consume: () => Promise.reject(new Error('no two-step code is asked here')) },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const addProgram = (input: Record<string, unknown> = {}, context = as()) =>
    new CreateProgram(gate, deps).execute(context, {
      key: 'buyer-club',
      name: 'Buyer club',
      audience: 'buyer',
      ...input,
    });
  const programId = async () => {
    const made = await addProgram();
    if (!made.ok) throw new Error(made.error.code);
    return made.value.program.id;
  };
  const addPlan = (program: unknown, input: Record<string, unknown> = {}, context = as()) =>
    new CreatePlan(gate, deps).execute(context, {
      programId: program,
      key: 'silver',
      name: 'Silver',
      ...input,
    });
  const plan = async (program: unknown, input: Record<string, unknown> = {}) => {
    const made = await addPlan(program, input);
    if (!made.ok) throw new Error(made.error.code);
    return made.value;
  };
  const save = (planId: unknown, version: unknown, content: unknown, context = as()) =>
    new SavePlanDraft(gate, deps).execute(context, { planId, version, content });

  it('adds a program that is off, in the zone of the Market, once per key', async () => {
    expect(await addProgram({ name: '  Buyer club ' })).toMatchObject({
      ok: true,
      value: {
        program: { name: 'Buyer club', status: 'off', timeZone: config.timezone, createdBy: ADMIN },
        plans: [],
      },
    });
    expect(await addProgram()).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'key', code: 'taken' }] },
    });
    expect(await addProgram({ key: 'Bad Key', name: ' ', audience: 'everyone' })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'key', code: 'value' },
          { path: 'name', code: 'value' },
          { path: 'audience', code: 'value' },
        ],
      },
    });
    expect(audit.map((entry) => [entry.action, entry.after])).toEqual([
      ['memberships.program.created', { audience: 'buyer' }],
    ]);
  });

  it('adds plans above each other with an empty draft; the first is the default', async () => {
    const program = await programId();
    expect(await plan(program, { key: 'bronze', name: 'Bronze' })).toMatchObject({
      rank: 1,
      isDefault: true,
      live: null,
      draft: { revision: 1, basedOnNumber: null, content: { benefits: [] }, offers: [] },
    });
    expect(await plan(program)).toMatchObject({ rank: 2, isDefault: false });
    expect(await addPlan(program)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'key', code: 'taken' }] },
    });
    expect(await addPlan(id(0x99))).toEqual({
      ok: false,
      error: { code: 'memberships.not-found' },
    });
    const list = await new ListPrograms(gate, deps).execute(as(), {});
    expect(list.ok && list.value.map((view) => view.plans.map((p) => p.key))).toEqual([
      ['bronze', 'silver'],
    ]);
  });

  it('copies the live version of a plan of the same program, under the new name', async () => {
    await new SeedSellerPlans(gate, deps).execute(testCallContext(market, 'system'), {});
    const program = builder.programs[0]!.id;
    const pro = builder.plans.find((p) => p.key === 'pro')!;
    const copy = await plan(program, { key: 'wholesale', name: 'Wholesale', copyOf: pro.id });
    expect(copy).toMatchObject({ rank: 4, isDefault: false });
    expect(copy.draft!.content.presentation.names).toEqual({ en: 'Wholesale' });
    expect(copy.draft!.content.benefits).toEqual(
      builder.versions.find((v) => v.planId === pro.id)!.content.benefits,
    );
    const elsewhere = await programId();
    expect(await addPlan(elsewhere, { copyOf: pro.id })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'copyOf', code: 'value' }] },
    });
  });

  it('saves a draft at the revision the admin saw; a second admin with the same one is refused', async () => {
    const program = await programId();
    const made = await plan(program);
    const content = {
      ...made.draft!.content,
      offers: [
        {
          kind: 'pass',
          price: { amountMinor: 9_900, currency: config.defaultCurrency },
          months: 12,
          trialDays: 0,
          capacity: null,
        },
      ],
    };
    expect(await save(made.id, 1, content)).toMatchObject({
      ok: true,
      value: { draft: { revision: 2, offers: content.offers, updatedBy: ADMIN } },
    });
    expect(await save(made.id, 1, { ...content, offers: [] })).toEqual({
      ok: false,
      error: { code: 'memberships.conflict' },
    });
    const view = await new ViewProgram(gate, deps).execute(as(), { programId: program });
    expect(view.ok && view.value.plans[0]!.draft).toMatchObject({
      revision: 2,
      offers: content.offers,
    });
    expect(await save(made.id, 2, { ...content, offers: 'none' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'offers', code: 'type' }] },
    });
    expect(audit.at(-1)).toMatchObject({
      action: 'memberships.plan-draft.saved',
      after: { revision: 2 },
    });
  });

  it('starts the first draft of a live plan from version 0, and the live version stays', async () => {
    await new SeedSellerPlans(gate, deps).execute(testCallContext(market, 'system'), {});
    const starter = builder.plans[0]!;
    const live = builder.versions[0]!;
    const content = { ...live.content, benefits: [], offers: [] };
    expect(await save(starter.id, 0, content)).toMatchObject({
      ok: true,
      value: { live: { number: 1 }, draft: { revision: 1, basedOnNumber: 1 } },
    });
    expect(await save(starter.id, 0, content)).toMatchObject({
      error: { code: 'memberships.conflict' },
    });
    expect(builder.versions).toHaveLength(3);
  });

  it('refuses a retired plan or program, and never crosses Markets', async () => {
    const program = await programId();
    const made = await plan(program);
    const content = { ...made.draft!.content, offers: [] };
    expect(await save(made.id, 1, content, as('admin', other))).toEqual({
      ok: false,
      error: { code: 'memberships.not-found' },
    });
    expect(
      await new ViewProgram(gate, deps).execute(as('admin', other), { programId: program }),
    ).toEqual({ ok: false, error: { code: 'memberships.not-found' } });
    builder.plans[0] = { ...builder.plans[0]!, retiredAt: T0 };
    expect(await save(made.id, 1, content)).toEqual({
      ok: false,
      error: { code: 'memberships.conflict' },
    });
    builder.programs[0] = { ...builder.programs[0]!, status: 'retired' };
    expect(await addPlan(program, { key: 'gold' })).toEqual({
      ok: false,
      error: { code: 'memberships.conflict' },
    });
  });

  it('refuses a seller and an admin acting as a seller, and writes nothing', async () => {
    const program = await programId();
    const made = await plan(program);
    const before = audit.length;
    for (const context of [as('seller'), actingAs()]) {
      for (const result of [
        await addProgram({ key: 'second' }, context),
        await addPlan(program, { key: 'gold' }, context),
        await save(made.id, 1, { ...made.draft!.content, offers: [] }, context),
      ]) {
        expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
      }
    }
    expect(audit).toHaveLength(before);
  });

  it('answers the library in the currency of the Market', async () => {
    const library = await new ViewPlanLibrary(gate, deps).execute(as(), {});
    expect(library).toMatchObject({
      ok: true,
      value: { currency: config.defaultCurrency, defaultLocale: config.defaultLocale },
    });
  });

  it('reads with the view key and writes with the draft key', () => {
    const keys = (useCase: { readonly access: unknown }) =>
      (useCase.access as { rule: { allOf: readonly string[] } }).rule.allOf;
    for (const useCase of [ListPrograms, ViewProgram, ViewPlanLibrary]) {
      expect(keys(useCase)).toEqual([MEMBERSHIPS_PLAN_VIEW.key]);
    }
    for (const useCase of [CreateProgram, CreatePlan, SavePlanDraft]) {
      expect(keys(useCase)).toEqual([MEMBERSHIPS_PLAN_DRAFT.key]);
    }
  });
});
