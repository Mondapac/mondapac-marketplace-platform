import { unusedChangeTrail } from '../../../../test/support/change-trail-fakes';
import { parseId, Temporal } from '@mondapac/shared-kernel';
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
import type { AssistantDependencies } from './assistant-dependencies';
import type { SellerAssistantGrant } from './ports/seller-assistant';
import {
  FakeInsights,
  FakePreviewTokens,
  FakePriceListSource,
  FakeSellerTodaySource,
  FakeRuntime,
  FakeSellerFileRuntime,
  FakeSellerRuntime,
  FakeSellerTools,
  FakeTools,
  FixedBlockedWords,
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
import { ViewSellerToday } from './use-cases/view-seller-today.use-case';

// The Today card of the seller assistant (phase 3), in memory on both Market fixtures: who may read,
// what the Market's switch, the plan and its `today` feature decide, the read rate, and that the
// counts reach the panel as the owning modules gave them (a part the seller may not read is null).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-09T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const ADMIN = id<'Account'>(0xad);
const PRO: SellerAssistantGrant = {
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 50,
  features: ['price-list', 'today'],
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

describe.each(TEST_MARKET_IDS)('seller Today card in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let today = new FakeSellerTodaySource();
  let settings: MemorySellerSettings;
  let entitlements: FixedSellerEntitlements;
  let limits: MemoryLimits;
  let audit: RecordingAudit;
  let deps: AssistantDependencies;

  const sellerUser = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: SELLER,
      }),
      'price-list-abcd',
    );
  const actingAs = (): CallContext => {
    const base = sellerUser();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };
  const customer = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id<'Account'>(0xc1),
        sessionId: id<'Session'>(0x63),
        sellerId: null,
      }),
      'price-list-customer',
    );
  const view = (context = sellerUser()) => new ViewSellerToday(gate, deps).execute(context, {});

  beforeEach(() => {
    today = new FakeSellerTodaySource();
    settings = new MemorySellerSettings();
    settings.put(market, { enabled: true });
    entitlements = new FixedSellerEntitlements();
    entitlements.grant = PRO;
    limits = new MemoryLimits();
    audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork();
    deps = {
      unitOfWork,
      settings: { latest: () => Promise.resolve(null), append: () => Promise.resolve(false) },
      runtime: new FakeRuntime(),
      audit,
      clock: new FixedClock(T0),
      conversations: new MemoryConversations(),
      feedback: new MemoryFeedback(new MemoryConversations()),
      insights: new FakeInsights(),
      spend: new MemorySpend(),
      tools: new FakeTools(),
      limits,
      guestTokens: new SequenceGuestTokens(),
      calendar: new UtcCalendar(),
      outbox: new RecordingOutbox(),
      quickPrompts: new FixedQuickPrompts(),
      blockedWords: new FixedBlockedWords(),
      previewTokens: new FakePreviewTokens(),
      trail: unusedChangeTrail,
      stepUp: new FakeStepUp(),
      sellerSettings: settings,
      sellerUsage: new MemorySellerUsage(),
      sellerEntitlements: entitlements,
      sellerRuntime: new FakeSellerRuntime(),
      sellerFileRuntime: new FakeSellerFileRuntime(),
      listPhotoRuntime: new FakeListPhotoRuntime(),
      listPhotoPreparer: new FakeListPhotoPreparer(),
      sellerTools: new FakeSellerTools(),
      changeSets: new MemoryChangeSets(),
      changeSetAccess: new FixedChangeSetAccess(),
      priceLists: new FakePriceListSource(),
      sellerToday: today,
    };
  });

  it('answers the counts from the owning modules with the seller own context', async () => {
    const result = await view();
    expect(result).toEqual({
      ok: true,
      value: {
        offers: { drafts: 5, inReview: 3, changesNeeded: 1, badgePaused: 2, capped: false },
        stock: { low: 4, out: 12, capped: false },
        asOf: T0.toString(),
      },
    });
    expect(today.calls).toHaveLength(1);
    expect(today.calls[0]!.actor).toEqual(sellerUser().actor);
  });

  it('passes a part the seller may not read as null', async () => {
    today.result = {
      ok: true,
      value: { offers: null, stock: { low: 0, out: 1, capped: true } },
    };
    const result = await view();
    expect(result.ok && result.value.offers).toBeNull();
    expect(result.ok && result.value.stock).toEqual({ low: 0, out: 1, capped: true });
  });

  it('refuses a customer and a Login-as-Seller session', async () => {
    const refused = await view(customer());
    expect(refused.ok).toBe(false);
    const acting = await view(actingAs());
    expect(acting).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(today.calls).toHaveLength(0);
  });

  it('is off when the Market switch is off, not in plan, or the plan has no today feature', async () => {
    settings.put(market, { enabled: false });
    expect(await view()).toEqual({ ok: false, error: { code: 'assistant.off' } });
    settings.put(market, { enabled: true });
    entitlements.grant = null;
    expect(await view()).toEqual({ ok: false, error: { code: 'assistant.not-in-plan' } });
    entitlements.grant = { ...PRO, features: ['price-list'] };
    expect(await view()).toEqual({ ok: false, error: { code: 'assistant.feature-off' } });
    expect(today.calls).toHaveLength(0);
  });

  it('throttles past 30 reads in 10 minutes and answers unavailable when a source fails', async () => {
    for (let n = 0; n < 30; n += 1) expect((await view()).ok).toBe(true);
    const throttled = await view();
    expect(!throttled.ok && throttled.error.code).toBe('request.throttled');
    limits = new MemoryLimits();
    deps = { ...deps, limits };
    today.result = { ok: false, error: { code: 'unavailable' } };
    expect(await view()).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
  });

  it('writes no audit row and reads nothing but counts', async () => {
    await view();
    expect(audit.entries).toHaveLength(0);
  });
});
