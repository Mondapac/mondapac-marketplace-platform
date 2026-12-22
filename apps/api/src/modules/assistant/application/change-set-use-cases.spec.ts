import { unusedChangeTrail } from '../../../../test/support/change-trail-fakes';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ChangeSetTarget, ProposedRow } from '../domain/change-set';
import type { AssistantDependencies } from './assistant-dependencies';
import {
  changeSourceOf,
  createChangeSet,
  type ChangeSetSummary,
  type CreateChangeSetInput,
} from './change-set-flow';
import type { SellerAssistantGrant } from './ports/seller-assistant';
import {
  FakeInsights,
  FakePreviewTokens,
  FakeRuntime,
  FakeSellerFileRuntime,
  FakeSellerRuntime,
  FakeSellerTools,
  FakeTools,
  FixedBlockedWords,
  FakePriceListSource,
  FakeSellerTodaySource,
  FixedChangeSetAccess,
  FixedQuickPrompts,
  FixedSellerEntitlements,
  MemoryChangeSets,
  MemoryConversations,
  MemoryFeedback,
  MemoryLimits,
  MemorySellerSettings,
  MemorySellerUsage,
  MemorySpend,
  RecordingOutbox,
  SequenceGuestTokens,
  UtcCalendar,
  FakeListPhotoPreparer,
  FakeListPhotoRuntime,
} from './testing/assistant-fakes';
import { DiscardSellerChangeSet } from './use-cases/discard-seller-change-set.use-case';
import { PurgeChangeSets } from './use-cases/purge-change-sets.use-case';
import { ViewSellerChangeSet } from './use-cases/view-seller-change-set.use-case';

// The ChangeSet engine's use in memory on both Market fixtures (seller assistant phase 1, PR 4):
// made only for the user's own conversation, within the Market's live cap and the plan's rows;
// read and discarded only by its own user (a teammate gets "not found"); rows of a right the user
// lost disappear at once; a save's row is used once; no AI in a Login-as-Seller session; the purge
// deletes expired sets.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-08T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const USER = id<'Account'>(0xa1);
const TEAMMATE = id<'Account'>(0xa2);
const SELLER = id<'Seller'>(0x51);
const ADMIN = id<'Account'>(0xad);
const CONVERSATION = '0199bbbb-0000-7000-8000-000000000001';
const OFFER = id<'Offer'>(0x0f);
const VARIANT = id<'Variant'>(0x0e);
const SOURCE = id<'Source'>(0x0d);

const PRO: SellerAssistantGrant = {
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 3,
  features: ['price-list', 'bulk-edit'],
  dailySpendCapMicroUsd: 500_000,
  source: 'plan',
};

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry) {
    this.entries.push(entry);
    return Promise.resolve();
  }
}

const PRICE: ChangeSetTarget = { kind: 'offer-price', offerId: OFFER, variantId: VARIANT };
const STOCK: ChangeSetTarget = {
  kind: 'offer-stock',
  offerId: OFFER,
  variantId: VARIANT,
  sourceId: SOURCE,
};

describe.each(TEST_MARKET_IDS)('seller change sets in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let sellerSettings: MemorySellerSettings;
  let entitlements: FixedSellerEntitlements;
  let conversations: MemoryConversations;
  let changeSets: MemoryChangeSets;
  let access: FixedChangeSetAccess;
  let audit: RecordingAudit;
  let clock: FixedClock;
  let deps: AssistantDependencies;

  const sellerUser = (accountId: Id<'Account'> = USER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: SELLER,
      }),
      'seller-change-set-abcd',
    );
  const actingAs = (): CallContext => {
    const base = sellerUser();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  const rows = (): ProposedRow[] => [
    {
      target: PRICE,
      before: money(1850n, currency),
      value: money(1990n, currency),
      baseVersion: 4,
      sourceLine: 2,
    },
    { target: STOCK, before: 3, value: 40, baseVersion: 7, sourceLine: 2 },
  ];
  const create = (
    overrides: Partial<CreateChangeSetInput> = {},
    context: CallContext = sellerUser(),
  ) =>
    createChangeSet(deps, context, {
      conversationId: CONVERSATION,
      kind: 'price-list',
      promptVersion: 'seller-assistant-2',
      currency,
      instruction: null,
      rows: rows(),
      ...overrides,
    });
  const created = async (): Promise<ChangeSetSummary> => {
    const result = await create();
    if (!result.ok) throw new Error(`not created: ${result.error.code}`);
    return result.value;
  };
  const view = (setId: unknown, context = sellerUser()) =>
    new ViewSellerChangeSet(gate, deps).execute(context, { id: setId });
  const discard = (setId: unknown, context = sellerUser()) =>
    new DiscardSellerChangeSet(gate, deps).execute(context, { id: setId });

  beforeEach(async () => {
    const unitOfWork = new FakeUnitOfWork();
    sellerSettings = new MemorySellerSettings();
    sellerSettings.put(market, { enabled: true, liveChangeSetsPerSeller: 2 });
    entitlements = new FixedSellerEntitlements();
    entitlements.grant = PRO;
    conversations = new MemoryConversations();
    changeSets = new MemoryChangeSets();
    access = new FixedChangeSetAccess();
    audit = new RecordingAudit();
    clock = new FixedClock(T0);
    deps = {
      unitOfWork,
      settings: { latest: () => Promise.resolve(null), append: () => Promise.resolve(false) },
      runtime: new FakeRuntime(),
      audit,
      clock,
      conversations,
      feedback: new MemoryFeedback(conversations),
      insights: new FakeInsights(),
      spend: new MemorySpend(),
      tools: new FakeTools(),
      limits: new MemoryLimits(),
      guestTokens: new SequenceGuestTokens(),
      calendar: new UtcCalendar(),
      outbox: new RecordingOutbox(),
      quickPrompts: new FixedQuickPrompts(),
      blockedWords: new FixedBlockedWords(),
      previewTokens: new FakePreviewTokens(),
      trail: unusedChangeTrail,
      stepUp: new FakeStepUp(),
      sellerSettings,
      sellerUsage: new MemorySellerUsage(),
      sellerEntitlements: entitlements,
      sellerRuntime: new FakeSellerRuntime(),
      sellerFileRuntime: new FakeSellerFileRuntime(),
      listPhotoRuntime: new FakeListPhotoRuntime(),
      listPhotoPreparer: new FakeListPhotoPreparer(),
      sellerTools: new FakeSellerTools(),
      changeSets,
      changeSetAccess: access,
      priceLists: new FakePriceListSource(),
      sellerToday: new FakeSellerTodaySource(),
    };
    await unitOfWork.run(market, async () => {
      await conversations.create(market, {
        id: CONVERSATION,
        owner: { kind: 'seller-user', accountId: USER, sellerId: SELLER },
        turns: 1,
        retentionDays: 0,
        startedAt: T0,
      });
      return { ok: true, value: undefined };
    });
  });

  describe('making one', () => {
    it('stores the rows for 30 minutes and audits counts only', async () => {
      const summary = await created();
      expect(summary).toMatchObject({
        kind: 'price-list',
        rows: 2,
        unchanged: 0,
        withheld: 0,
        expiresAt: T0.add({ minutes: 30 }).toString(),
      });
      expect(summary.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'assistant.change-set.created',
        targetId: CONVERSATION,
      });
      expect(
        JSON.stringify(audit.entries[0], (_k, v: unknown) =>
          typeof v === 'bigint' ? v.toString() : v,
        ),
      ).not.toContain('1990');
    });

    it("refuses another user's conversation, a teammate's too", async () => {
      expect(await create({}, sellerUser(TEAMMATE))).toEqual({
        ok: false,
        error: { code: 'assistant.conversation-not-found' },
      });
      expect(await create({ conversationId: 'not-an-id' })).toMatchObject({
        ok: false,
        error: { code: 'assistant.conversation-not-found' },
      });
    });

    it("stops at the Market's number of open sets; a discarded or expired one frees a place", async () => {
      const first = await created();
      await created();
      expect(await create()).toEqual({
        ok: false,
        error: { code: 'assistant.change-set-limit', limit: 2 },
      });
      expect((await discard(first.id)).ok).toBe(true);
      await created();
      clock.set(T0.add({ minutes: 31 }));
      expect((await create()).ok).toBe(true);
    });

    it("holds at most the plan's rows per file", async () => {
      const many = [1, 2, 3, 4].map((n): ProposedRow => ({
        target: { kind: 'offer-price', offerId: OFFER, variantId: id<'Variant'>(0x100 + n) },
        before: null,
        value: money(100n, currency),
        baseVersion: null,
        sourceLine: n,
      }));
      expect(await create({ rows: many })).toEqual({
        ok: false,
        error: { code: 'assistant.change-set-too-large', maxRows: 3 },
      });
    });

    it("needs the Market switch, the plan and the kind's feature, and no Login as Seller", async () => {
      expect(await create({}, actingAs())).toMatchObject({
        ok: false,
        error: { code: 'access.acting-as-refused' },
      });
      entitlements.grant = { ...PRO, features: ['today'] };
      expect(await create()).toMatchObject({ ok: false, error: { code: 'assistant.feature-off' } });
      entitlements.grant = null;
      expect(await create()).toMatchObject({ ok: false, error: { code: 'assistant.not-in-plan' } });
      entitlements.grant = PRO;
      sellerSettings.put(market, { enabled: false });
      expect(await create()).toMatchObject({ ok: false, error: { code: 'assistant.off' } });
      expect(changeSets.sets).toHaveLength(0);
    });

    it('gives no price suggestion to a user without the price key', async () => {
      access.held = new Set(['stock', 'draft']);
      expect(await created()).toMatchObject({ rows: 1, withheld: 1 });
      expect(changeSets.sets[0]!.rows.map((row) => row.target.kind)).toEqual(['offer-stock']);
    });
  });

  describe('reading and discarding', () => {
    it('shows the rows as wire values to their own user only', async () => {
      const summary = await created();
      expect(await view(summary.id)).toEqual({
        ok: true,
        value: {
          id: summary.id,
          kind: 'price-list',
          state: 'live',
          createdAt: T0.toString(),
          expiresAt: T0.add({ minutes: 30 }).toString(),
          rows: [
            {
              rowNo: 1,
              target: PRICE,
              before: { amount: '1850', currency },
              after: { amount: '1990', currency },
              baseVersion: 4,
              sourceLine: 2,
              used: false,
            },
            {
              rowNo: 2,
              target: STOCK,
              before: { count: 3 },
              after: { count: 40 },
              baseVersion: 7,
              sourceLine: 2,
              used: false,
            },
          ],
        },
      });
      expect(await view(summary.id, sellerUser(TEAMMATE))).toEqual({
        ok: false,
        error: { code: 'assistant.change-set-not-found' },
      });
      expect(await discard(summary.id, sellerUser(TEAMMATE))).toMatchObject({ ok: false });
      expect(await view('garbage')).toMatchObject({ ok: false });
    });

    it('drops the rows of a right the user lost since, at once', async () => {
      const summary = await created();
      access.held = new Set(['stock']);
      const read = await view(summary.id);
      expect(read.ok && read.value.rows.map((row) => row.target.kind)).toEqual(['offer-stock']);
    });

    it('says expired after 30 minutes and refuses to discard it then', async () => {
      const summary = await created();
      clock.set(T0.add({ minutes: 30 }));
      const read = await view(summary.id);
      expect(read.ok && read.value.state).toBe('expired');
      expect(await discard(summary.id)).toMatchObject({
        ok: false,
        error: { code: 'assistant.change-set-not-found' },
      });
    });

    it('refuses a Login-as-Seller session and a switched-off assistant', async () => {
      const summary = await created();
      // The gate refuses it first (access.denied); the flow would too.
      expect(await view(summary.id, actingAs())).toMatchObject({ ok: false });
      expect(await discard(summary.id, actingAs())).toMatchObject({ ok: false });
      sellerSettings.put(market, { enabled: false });
      expect(await view(summary.id)).toMatchObject({ ok: false, error: { code: 'assistant.off' } });
    });
  });

  describe('the source of a saved value', () => {
    const saved = (
      setId: unknown,
      target: ChangeSetTarget,
      value: bigint,
      context = sellerUser(),
    ) => changeSourceOf(deps, context, { changeSetId: setId, target, saved: value });

    it('is assistant once, then manual; edited when the seller changed it', async () => {
      const summary = await created();
      expect(await saved(summary.id, PRICE, 1990n)).toBe('assistant');
      expect(await saved(summary.id, PRICE, 1990n)).toBe('manual');
      expect(await saved(summary.id, STOCK, 35n)).toBe('assistant-edited');
      const read = await view(summary.id);
      expect(read.ok && read.value.state).toBe('used');
    });

    it('is manual for another user, a forged id, an expired set or a lost right', async () => {
      const summary = await created();
      expect(await saved(summary.id, PRICE, 1990n, sellerUser(TEAMMATE))).toBe('manual');
      expect(await saved('0199bbbb-0000-7000-8000-00000000ffff', PRICE, 1990n)).toBe('manual');
      expect(await saved(summary.id, PRICE, 1990n, actingAs())).toBe('manual');
      access.held = new Set(['stock']);
      expect(await saved(summary.id, PRICE, 1990n)).toBe('manual');
      access.held = new Set(['price', 'stock', 'draft']);
      clock.set(T0.add({ minutes: 30 }));
      expect(await saved(summary.id, PRICE, 1990n)).toBe('manual');
    });
  });

  it('purges sets an hour past their expiry', async () => {
    await created();
    const purge = () =>
      new PurgeChangeSets(gate, deps).execute(
        testCallContext(market, 'system', 'purge-change-sets'),
        {},
      );
    clock.set(T0.add({ minutes: 89 }));
    expect(await purge()).toEqual({ ok: true, value: { purged: 0 } });
    clock.set(T0.add({ minutes: 91 }));
    expect(await purge()).toEqual({ ok: true, value: { purged: 1 } });
    expect(changeSets.sets).toHaveLength(0);
  });
});
