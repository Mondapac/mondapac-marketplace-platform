import { money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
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
import type { ProgramStatus } from '../domain/programs';
import { plainContent, type PlanOffer, type VersionContent } from '../domain/version-content';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import type { MembershipsDependencies } from './memberships-dependencies';
import { facadeOf } from '../../../../test/support/memberships-facade';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { PurchaseLedger } from './testing/purchase-ledger';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// What the store's pages may know of a program (build PR 1.4), in both Market fixtures: the public
// sees live versions of a program that is on and nothing else; drafts need an admin who may read
// the plans; the page editor gets names only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const PROGRAM = id<'MembershipProgram'>(1);
const ADMIN = { accountId: id<'Account'>(0xad), sessionId: id<'Session'>(0x61) };

const ASSISTANT = {
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list'],
  dailySpendCapMicroUsd: 500_000,
};
const NO_CONDITION = { audience: null, entry: null, stay: null };
const PHOTO = { cutoutMode: 'automatic', cutoutsPerMonth: 300, whenLimitReached: 'no-cutout' };

describe.each([['AU'], ['ZZ']] as const)('programs on the store pages in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const anyone = (on = market) => testCallContext(on, 'anonymous', 'page-anyone-abcd');
  const as = (population: 'admin' | 'seller' | 'customer'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        ...ADMIN,
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      'page-admin-abcd',
    );

  let builder: InMemoryPlanBuilder;
  let deps: MembershipsDependencies;
  let mayReadPlans: boolean;
  let currency: string;

  beforeEach(async () => {
    const clock = new FixedClock(T0);
    builder = new InMemoryPlanBuilder();
    mayReadPlans = true;
    const marketFacts = new ConfigMarketFacts(markets, new FakeTaxTopics());
    currency = marketFacts.of(market).currency;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: new InMemoryMemberships(),
      planBuilder: builder,
      members: new InMemoryMembers(),
      purchases: new PurchaseLedger(),
      marketFacts,
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: { record: () => Promise.resolve() },
      liveAdmin: {
        holds: (_context, admin, rule) =>
          Promise.resolve(
            mayReadPlans &&
              admin.sessionId === ADMIN.sessionId &&
              rule.name === 'memberships.view-plans',
          ),
      },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ADMIN.sessionId, verifiedAt: T0 })),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    await program('on');
  });

  const program = async (status: ProgramStatus) => {
    builder.programs.length = 0;
    await builder.addProgram(market, {
      id: PROGRAM,
      key: 'p',
      name: 'Our program',
      audience: 'seller',
      timeZone: 'UTC',
      status,
      version: 1,
      createdAt: T0,
      createdBy: null,
    });
  };
  const plan = async (
    n: number,
    versions: readonly VersionContent[],
    more: {
      readonly retired?: boolean;
      readonly isDefault?: boolean;
      /** Of the live version, the last one. */
      readonly offers?: readonly PlanOffer[];
    } = {},
  ): Promise<Id<'MembershipPlan'>> => {
    const planId = id<'MembershipPlan'>(0x100 + n);
    await builder.addPlan(market, {
      id: planId,
      programId: PROGRAM,
      key: `plan-${n}`,
      rank: n,
      isDefault: more.isDefault ?? false,
      retiredAt: more.retired === true ? T0 : null,
      version: 1,
      createdAt: T0,
      createdBy: null,
    });
    for (const [index, content] of versions.entries()) {
      await builder.addPublishedVersion(market, {
        id: id<'MembershipPlanVersion'>(0x1000 + n * 16 + index),
        planId,
        number: index + 1,
        content,
        offers: index === versions.length - 1 ? (more.offers ?? []) : [],
        publishedAt: T0,
        publishedBy: null,
        reason: null,
        appliesToMembers: false,
      });
    }
    return planId;
  };
  const openDraft = (planId: Id<'MembershipPlan'>, content: VersionContent) =>
    builder.addDraft(market, {
      id: id<'MembershipPlanVersion'>(0x9000 + builder.drafts.length),
      planId,
      revision: 1,
      basedOnNumber: null,
      content,
      offers: [],
      updatedAt: T0,
      updatedBy: null,
    });
  const read = (on = market, programId: string = PROGRAM, language: string | null = 'en') =>
    facadeOf(gate, deps).publicProgram(anyone(on), programId, language);
  const preview = (admin = ADMIN) =>
    facadeOf(gate, deps).previewProgram(anyone(), admin, PROGRAM, 'en');

  it('answers the live version of each plan, in rank order, with its offers', async () => {
    const price = money(3900n, currency);
    // The stored offer also says how many members it takes, which the public never reads.
    const stored = { amountMinor: 3900, currency };
    const second = await plan(2, [plainContent('Old name', []), plainContent('Pro', [])], {
      offers: [{ kind: 'fee', price: stored, months: 1, trialDays: 30, capacity: 50 }],
    });
    const first = await plan(1, [plainContent('Start', [])], { isDefault: true });
    const answer = await read();
    expect(answer).toEqual({
      id: PROGRAM,
      audience: 'seller',
      plans: [
        {
          id: first,
          name: 'Start',
          description: null,
          tone: 'neutral',
          isDefault: true,
          offers: [],
          benefits: [],
          ...NO_CONDITION,
        },
        {
          id: second,
          name: 'Pro',
          description: null,
          tone: 'neutral',
          isDefault: false,
          offers: [{ kind: 'fee', price, months: 1, trialDays: 30 }],
          benefits: [],
          ...NO_CONDITION,
        },
      ],
    });
  });

  it('answers only benefits in force, without our own cost cap', async () => {
    await plan(1, [
      plainContent('Pro', [
        { key: 'assistant.seller', value: ASSISTANT },
        { key: 'catalog.photo-studio', value: PHOTO },
        // A benefit that is only planned, and one this release does not know.
        { key: 'delivery.free', value: { minimum: { amountMinor: 7900, currency }, perMonth: 8 } },
        { key: 'delivery.free-over', value: { amount: 7900 } },
      ]),
    ]);
    await plan(2, [
      plainContent('Off', [
        { key: 'assistant.seller', value: { ...ASSISTANT, enabled: false } },
        { key: 'catalog.photo-studio', value: { ...PHOTO, cutoutMode: 'off' } },
      ]),
    ]);
    await plan(3, [
      plainContent('Broken', [{ key: 'catalog.photo-studio', value: { cutoutMode: 'magic' } }]),
    ]);
    const answer = await read();
    expect(answer?.plans.map((p) => p.benefits)).toEqual([
      [
        {
          key: 'assistant.seller',
          value: {
            messagesPerMonth: 300,
            filesPerMonth: 20,
            rowsPerFile: 500,
            features: ['price-list'],
          },
        },
        { key: 'catalog.photo-studio', value: { cutoutMode: 'automatic', cutoutsPerMonth: 300 } },
      ],
      [],
      [],
    ]);
    expect(JSON.stringify(answer?.plans.map((p) => p.benefits))).not.toContain('SpendCap');
  });

  it('leaves out drafts, retired plans, invite-only plans and conditions it cannot word', async () => {
    const draftOnly = await plan(1, []);
    await openDraft(draftOnly, plainContent('Secret', []));
    const changed = await plan(2, [plainContent('Live', [])]);
    await openDraft(changed, plainContent('Next name', []));
    await plan(3, [plainContent('Gone', [])], { retired: true });
    const base = plainContent('By invite', []);
    await plan(4, [{ ...base, presentation: { ...base.presentation, visibility: 'invite' } }]);
    await plan(5, [
      {
        ...plainContent('Spend first', []),
        entryConditions: { mode: 'any', items: [{ key: 'spend', value: {} }] },
      },
    ]);
    const spend = { amount: { amountMinor: 25_000, currency }, days: 90 };
    const untold: readonly { readonly key: string; readonly value: Record<string, unknown> }[] = [
      // Only planned, and naming a record a buyer cannot read.
      { key: 'customers.group', value: { groupIds: ['vip'] } },
      { key: 'orders.sellers', value: { count: 3, days: 90 } },
      // Stored in a shape or a currency this release does not read.
      { key: 'orders.spend', value: { ...spend, days: 0 } },
      { key: 'orders.spend', value: { ...spend, amount: { amountMinor: 1, currency: 'XXX' } } },
    ];
    for (const [index, item] of untold.entries()) {
      // Beside one that can be told: a card never leaves a condition out.
      const items = [{ key: 'orders.spend', value: spend }, item];
      await plan(6 + index, [
        {
          ...plainContent('Hidden', []),
          audience: { mode: 'all', items: [{ mode: 'any', items }] },
        },
      ]);
    }
    expect((await read())?.plans.map((p) => p.name)).toEqual(['Live']);
  });

  it('answers the conditions of a plan with their live numbers', async () => {
    const spend = {
      key: 'orders.spend',
      value: { amount: { amountMinor: 25_000, currency }, days: 90 },
    };
    const orders = {
      key: 'orders.count',
      value: { count: 5, days: 90, minOrder: { amountMinor: 3_000, currency } },
    };
    await plan(1, [
      {
        ...plainContent('Silver', []),
        entryConditions: { mode: 'any', items: [spend, { mode: 'all', items: [orders] }] },
        stayConditions: { mode: 'all', items: [orders] },
      },
    ]);
    const told = {
      key: 'orders.count',
      value: { count: 5, days: 90, minOrder: { amount: '3000', currency } },
    };
    const [silver] = (await read())?.plans ?? [];
    expect(silver).toMatchObject({
      audience: null,
      entry: {
        mode: 'any',
        items: [
          { key: 'orders.spend', value: { amount: { amount: '25000', currency }, days: 90 } },
          { mode: 'all', items: [told] },
        ],
      },
      stay: { mode: 'all', items: [told] },
    });
    // Plain data: the page's answer is sent as it is.
    expect(JSON.parse(JSON.stringify(silver?.entry))).toEqual(silver?.entry);
  });

  it('answers null for a program that is off, retired, unknown or of another Market', async () => {
    await plan(1, [plainContent('Pro', [])]);
    expect(await read(other)).toBeNull();
    expect(await read(market, id(0x77))).toBeNull();
    expect(await read(market, 'no-id')).toBeNull();
    for (const status of ['off', 'retired'] as const) {
      await program(status);
      expect(await read()).toBeNull();
    }
  });

  it('answers null when the store cannot be read', async () => {
    builder.programsForPages = () => Promise.reject(new Error('down'));
    expect(await read()).toBeNull();
    expect(await facadeOf(gate, deps).programChoices(as('admin'))).toBeNull();
  });

  it('names a plan in the language asked for, else in the language of the Market', async () => {
    const { defaultLocale } = deps.marketFacts.of(market);
    const base = plainContent('x', []);
    await plan(1, [
      {
        ...base,
        presentation: { ...base.presentation, names: { fa: 'طلایی', [defaultLocale]: 'Gold' } },
      },
    ]);
    expect((await read(market, PROGRAM, 'fa'))?.plans[0]?.name).toBe('طلایی');
    expect((await read(market, PROGRAM, 'tr'))?.plans[0]?.name).toBe('Gold');
    expect((await read(market, PROGRAM, null))?.plans[0]?.name).toBe('Gold');
  });

  describe('in the preview of a page', () => {
    beforeEach(async () => {
      const changed = await plan(1, [plainContent('Live', [])]);
      await openDraft(changed, plainContent('Next name', []));
      await plan(2, [plainContent('Same', [])]);
      await program('off');
    });

    it('shows drafts of a program that is off to an admin who may read the plans', async () => {
      const answer = await preview();
      expect(answer?.draft).toBe(true);
      expect(answer?.plans.map((p) => p.name)).toEqual(['Next name', 'Same']);
    });

    it('answers what the public gets when the admin may not read the plans', async () => {
      mayReadPlans = false;
      expect(await preview()).toBeNull();
      await program('on');
      const answer = await preview();
      expect(answer?.draft).toBe(false);
      expect(answer?.plans.map((p) => p.name)).toEqual(['Live', 'Same']);
    });

    it('never shows a retired program', async () => {
      await program('retired');
      expect(await preview()).toBeNull();
    });
  });

  it('gives an admin the names to choose from, without a price or a value', async () => {
    const live = await plan(1, [
      plainContent('Pro', [{ key: 'assistant.seller', value: ASSISTANT }]),
    ]);
    const draft = await plan(2, []);
    await openDraft(draft, plainContent('Next', []));
    const facade = facadeOf(gate, deps);
    expect(await facade.programChoices(as('admin'))).toEqual([
      {
        id: PROGRAM,
        name: 'Our program',
        audience: 'seller',
        status: 'on',
        plans: [
          { id: live, name: 'Pro', published: true },
          { id: draft, name: 'Next', published: false },
        ],
        benefits: ['assistant.seller'],
      },
    ]);
    for (const context of [as('seller'), as('customer'), anyone()]) {
      expect(await facade.programChoices(context)).toBeNull();
    }
  });
});
