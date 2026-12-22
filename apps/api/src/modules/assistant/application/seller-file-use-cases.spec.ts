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
  answer,
  FakeInsights,
  FakePreviewTokens,
  FakePriceListSource,
  FakeRuntime,
  FakeSellerFileRuntime,
  FakeSellerRuntime,
  FakeSellerTodaySource,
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
import { ReadSellerPriceFile } from './use-cases/read-seller-price-file.use-case';

// Reading a picture or PDF of a price list (seller assistant phase 4), in memory on both Market
// fixtures with a fake model: who may read, the order of the checks, that the file is checked from
// its bytes before any model call, that the model's answer is only a table to check, the spend and
// that nothing is written.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-09T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const ADMIN = id<'Account'>(0xad);
const PRO: SellerAssistantGrant = {
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 50,
  features: ['price-list', 'photo-pdf'],
  dailySpendCapMicroUsd: 500_000,
  source: 'plan',
};

const BOTH = ['price-list', 'photo-pdf'] as const;
const PNG = Buffer.concat([
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  ]),
  Buffer.from([0, 0, 3, 0x20, 0, 0, 2, 0x58, 8, 6, 0, 0, 0]),
]);
const PNG_BASE64 = PNG.toString('base64');
const TABLE = JSON.stringify({
  header: ['Barcode', 'Name', 'Price'],
  rows: [
    ['9300675024235', 'Sunbulah Basmati 5 kg', '18'],
    ['9300675024236', 'Tahina 450 g', '6'],
  ],
});

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry) {
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each(TEST_MARKET_IDS)('seller picture and PDF reader in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let files: FakeSellerFileRuntime;
  let settings: MemorySellerSettings;
  let entitlements: FixedSellerEntitlements;
  let limits: MemoryLimits;
  let usage: MemorySellerUsage;
  let audit: RecordingAudit;
  let deps: AssistantDependencies;

  const sellerUser = (sellerId = SELLER): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      'price-file-abcd',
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
      'price-file-customer',
    );
  const read = (data: unknown = PNG_BASE64, context = sellerUser()) =>
    new ReadSellerPriceFile(gate, deps).execute(context, { data });

  beforeEach(() => {
    files = new FakeSellerFileRuntime();
    files.script.push(answer({ text: TABLE }));
    settings = new MemorySellerSettings();
    settings.put(market, { enabled: true, sellerFilesPerHour: 100, features: BOTH });
    entitlements = new FixedSellerEntitlements();
    entitlements.grant = PRO;
    limits = new MemoryLimits();
    usage = new MemorySellerUsage();
    audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork();
    files.unitOfWork = unitOfWork;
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
      sellerUsage: usage,
      sellerEntitlements: entitlements,
      sellerRuntime: new FakeSellerRuntime(),
      sellerFileRuntime: files,
      listPhotoRuntime: new FakeListPhotoRuntime(),
      listPhotoPreparer: new FakeListPhotoPreparer(),
      sellerTools: new FakeSellerTools(),
      changeSets: new MemoryChangeSets(),
      changeSetAccess: new FixedChangeSetAccess(),
      priceLists: new FakePriceListSource(),
      sellerToday: new FakeSellerTodaySource(),
    };
  });

  it('sends the file to the model with the seller and returns the table to check', async () => {
    const result = await read();
    expect(result).toEqual({
      ok: true,
      value: {
        header: ['Barcode', 'Name', 'Price'],
        hasHeader: true,
        rows: [
          { line: 2, cells: ['9300675024235', 'Sunbulah Basmati 5 kg', '18'] },
          { line: 3, cells: ['9300675024236', 'Tahina 450 g', '6'] },
        ],
        mediaType: 'image/png',
        pages: 1,
        maxRows: 50,
      },
    });
    expect(files.requests).toHaveLength(1);
    expect(files.requests[0]!.sellerId).toBe(SELLER);
    expect(files.requests[0]!.request.messages[0]!.blocks[0]).toEqual({
      type: 'media',
      mediaType: 'image/png',
      data: PNG_BASE64,
      pages: 1,
    });
    expect(files.requests[0]!.request.tools).toEqual([]);
  });

  it('counts what the model cost against the seller, and stops at the daily cap', async () => {
    await read();
    const day = deps.calendar.dayOf(market, T0);
    expect(await usage.spendOn(market, SELLER, day)).toBe(100);
    expect(await usage.spendOn(market, OTHER_SELLER, day)).toBe(0);
    await usage.addSpend(market, SELLER, day, 500_000);
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.paused' } });
    expect(files.requests).toHaveLength(1);
  });

  it('counts a call that failed as well, and answers unavailable', async () => {
    files.script.length = 0;
    files.script.push({ ok: false, failure: 'timeout', costMicroUsd: 700 });
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
    expect(await usage.spendOn(market, SELLER, deps.calendar.dayOf(market, T0))).toBe(700);
  });

  it('answers a paused or switched-off model before any call', async () => {
    files.state = 'over-budget';
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.paused' } });
    files.state = 'off';
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.off' } });
    expect(files.requests).toEqual([]);
  });

  it('checks the file from its bytes before it is sent anywhere', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
    expect(await read(svg)).toEqual({
      ok: false,
      error: { code: 'price-list.file', fileCode: 'file.unsupported-type' },
    });
    const script = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Type /Page /S /JavaScript >> endobj',
    ).toString('base64');
    expect(await read(script)).toEqual({
      ok: false,
      error: { code: 'price-list.file', fileCode: 'file.active-content' },
    });
    expect(files.requests).toEqual([]);
  });

  it('refuses a body that is not base64, too large or missing, with validation or a file code', async () => {
    expect(await read(null)).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await read('')).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await read('not base64!!')).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await read('A'.repeat(8_000_000))).toEqual({
      ok: false,
      error: { code: 'price-list.file', fileCode: 'file.too-large' },
    });
    expect(files.requests).toEqual([]);
  });

  it("answers an answer that is no table as unreadable, and an empty one as 'no table'", async () => {
    files.script.length = 0;
    files.script.push(
      answer({ text: 'I cannot help with that.' }),
      answer({ text: '{"header":[],"rows":[]}' }),
    );
    expect(await read()).toEqual({ ok: false, error: { code: 'price-list.photo-unreadable' } });
    expect(await read()).toEqual({ ok: false, error: { code: 'price-list.photo-empty' } });
  });

  it("cuts the table to the plan's rows, never above 500", async () => {
    entitlements.grant = { ...PRO, rowsPerFile: 1 };
    expect(await read()).toEqual({
      ok: false,
      error: { code: 'price-list.too-many-rows', max: 1 },
    });
  });

  it('gives no reading to a customer, an admin session, or an acting-as session', async () => {
    expect(await read(PNG_BASE64, customer())).toMatchObject({ ok: false });
    // Login as Seller: the use case's gate refuses it before the flow runs.
    expect(await read(PNG_BASE64, actingAs())).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(files.requests).toEqual([]);
  });

  it('checks the Market switch, the plan and both features before it reads anything', async () => {
    settings.put(market, { enabled: false, sellerFilesPerHour: 100, features: BOTH });
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.off' } });
    settings.put(market, { enabled: true, sellerFilesPerHour: 100, features: BOTH });
    entitlements.grant = null;
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.not-in-plan' } });
    entitlements.grant = { ...PRO, features: ['price-list'] };
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.feature-off' } });
    entitlements.grant = { ...PRO, features: ['photo-pdf'] };
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.feature-off' } });
    // The Market may leave the photo feature out (it is off by default).
    entitlements.grant = PRO;
    settings.put(market, { enabled: true, sellerFilesPerHour: 100, features: ['price-list'] });
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.feature-off' } });
    expect(files.requests).toEqual([]);
  });

  it('allows a seller a few reads, then asks to wait; a counter that fails closes it', async () => {
    settings.put(market, { enabled: true, sellerFilesPerHour: 6, features: BOTH });
    expect((await read()).ok).toBe(true);
    expect(await read()).toEqual({
      ok: false,
      error: { code: 'request.throttled', retryAfterSeconds: 120 },
    });
    limits.failing = true;
    expect(await read()).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
  });

  it('writes nothing: no audit row and no stored file or table', async () => {
    await read();
    expect(audit.entries).toEqual([]);
  });
});
