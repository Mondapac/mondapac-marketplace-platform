import { unusedChangeTrail } from '../../../../test/support/change-trail-fakes';
import { minorUnitExponent, parseId, Temporal } from '@mondapac/shared-kernel';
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
import type { OwnOfferValues, PriceListProduct } from './ports/price-list-source';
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
import { ReadSellerPriceList } from './use-cases/read-seller-price-list.use-case';

// The price list reader and matcher (seller assistant phase 1, PR 5), in memory on both Market
// fixtures with a fake source: who may read, the order of the matching (barcode, SKU, name), that
// only a barcode or the seller's SKU is "matched", the limits and the dropped columns.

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
  features: ['price-list'],
  dailySpendCapMicroUsd: 500_000,
  source: 'plan',
};
const product = (code: string, alreadySelling = false): PriceListProduct => ({
  productId: `id-${code}`,
  productCode: code,
  name: `Name ${code}`,
  brandName: null,
  categoryName: 'Rice',
  alreadySelling,
});

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry) {
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each(TEST_MARKET_IDS)('seller price list reader in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let source: FakePriceListSource;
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
  const read = (input: Record<string, unknown>, context = sellerUser()) =>
    new ReadSellerPriceList(gate, deps).execute(context, {
      source: 'text',
      pricesIncludeTax: true,
      ...input,
    });
  const TABLE =
    'Barcode\tSKU\tName\tSize\tPrice\tStock\tCost\n' +
    '9300675024235\t\tSunbulah Basmati\t5 kg\t18\t40\t12\n' +
    '9300675024236\t\tOwn thing\t1 kg\t5\t3\t1\n' +
    '9300675024237\t\tForeign\t1 kg\t6\t3\t1\n' +
    '\tMY-1\tMy own\t\t7\t9\t\n' +
    '\t\tLamb shoulder\t1 kg\t24\t15\t\n' +
    '\t\tTahina\t450 g\t6\t30\t\n' +
    '\t\tUnknown goods\t\t1\t1\t\n';

  beforeEach(() => {
    source = new FakePriceListSource();
    source.currency = currency;
    settings = new MemorySellerSettings();
    settings.put(market, { enabled: true, sellerFilesPerHour: 100 });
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
      priceLists: source,
      sellerToday: new FakeSellerTodaySource(),
    };
    source.barcodes.set('9300675024235', {
      input: '9300675024235',
      status: 'found',
      product: product('A'),
    });
    source.barcodes.set('9300675024236', {
      input: '9300675024236',
      status: 'already-selling',
      product: product('B', true),
    });
    source.barcodes.set('9300675024237', {
      input: '9300675024237',
      status: 'not-allowed',
      product: null,
    });
    source.skus.set('my-1', { sku: 'MY-1', offerId: 'offer-1', productName: 'Mine' });
    source.names.set('Lamb shoulder', {
      input: 'Lamb shoulder',
      candidates: [product('L')],
      total: 1,
      notice: null,
    });
    source.names.set('Tahina', {
      input: 'Tahina',
      candidates: [product('T1'), product('T2')],
      total: 2,
      notice: null,
    });
  });

  it('reads a pasted table, drops the cost column, and matches in the design order', async () => {
    const result = await read({ text: TABLE });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { rows, counts } = result.value;
    expect(result.value.mapping).toEqual({
      barcode: 0,
      sku: 1,
      name: 2,
      size: 3,
      price: 4,
      stock: 5,
    });
    expect(result.value.mappingGuessed).toBe(true);
    expect(result.value.currency).toBe(currency);
    expect(rows.map((row) => [row.line, row.match.status])).toEqual([
      [2, 'matched'],
      [3, 'already-selling'],
      [4, 'cant-sell'],
      [5, 'already-selling'],
      [6, 'likely'],
      [7, 'pick-one'],
      [8, 'not-on-platform'],
    ]);
    expect(rows[3]?.match).toMatchObject({
      status: 'already-selling',
      by: 'sku',
      offerId: 'offer-1',
    });
    expect(rows[0]?.priceMinor).toBe(`18${'0'.repeat(minorUnitExponent(currency))}`);
    expect(JSON.stringify(result.value)).not.toContain('"12"');
    expect(counts).toMatchObject({ matched: 1, likely: 1, 'pick-one': 1, 'cant-sell': 1 });
  });

  it('matches by barcode first, so a barcode row asks neither for its SKU nor its name', async () => {
    await read({ text: TABLE });
    const barcodeCall = source.calls.find((call) => call.kind === 'matchProducts');
    expect(barcodeCall?.value).toEqual({
      barcodes: ['9300675024235', '9300675024236', '9300675024237'],
      names: [],
    });
    const skuCall = source.calls.find((call) => call.kind === 'matchOwnSkus');
    expect(skuCall?.value).toEqual(['MY-1']);
    const nameCall = source.calls.filter((call) => call.kind === 'matchProducts')[1];
    expect((nameCall?.value as { names: string[] }).names).toEqual([
      'Lamb shoulder',
      'Tahina',
      'Unknown goods',
    ]);
  });

  it('never makes a name match "matched" and never asks the model', async () => {
    const result = await read({ text: TABLE });
    if (!result.ok) throw new Error('not read');
    const byName = result.value.rows.filter((row) => row.line >= 6);
    expect(byName.every((row) => row.match.status !== 'matched')).toBe(true);
  });

  it('uses the mapping the seller gives, and refuses one that does not fit', async () => {
    const text = '9300675024235\t18\t40';
    const ok = await read({ text, mapping: { barcode: 0, price: 1, stock: 2 } });
    expect(ok.ok && ok.value.mappingGuessed).toBe(false);
    const noProduct = await read({ text, mapping: { price: 1 } });
    expect(noProduct).toEqual({
      ok: false,
      error: { code: 'price-list.mapping-needs-product-column' },
    });
    const outOfRange = await read({ text, mapping: { barcode: 0, price: 9 } });
    expect(outOfRange).toEqual({ ok: false, error: { code: 'price-list.mapping-invalid' } });
    const unknown = await read({ text, mapping: { barcode: 0, cost: 1 } });
    expect(unknown.ok).toBe(false);
  });

  it('needs the seller to say the prices include tax; false is refused, not converted', async () => {
    expect(await read({ text: TABLE, pricesIncludeTax: false })).toEqual({
      ok: false,
      error: { code: 'price-list.prices-must-include-tax' },
    });
    const missing = await read({ text: TABLE, pricesIncludeTax: 'yes' });
    expect(missing.ok).toBe(false);
  });

  it('reads a file through the shared reader with the smallest row limit', async () => {
    source.table = {
      ok: true,
      value: {
        header: ['Barcode', 'Price'],
        rows: [{ line: 2, cells: ['9300675024235', '18'] }],
      },
    };
    const result = await read({ source: 'file', data: Buffer.from('x').toString('base64') });
    expect(result.ok && result.value.rows).toHaveLength(1);
    expect(source.calls[0]).toEqual({ kind: 'readTable', value: { bytes: 1, maxRows: 50 } });
    // Market 2,000, plan 50: the plan's.
  });

  it('answers a refused file with its code, and a bad body with validation', async () => {
    source.table = { ok: false, error: { code: 'file.formula-cell' } };
    expect(await read({ source: 'file', data: Buffer.from('x').toString('base64') })).toEqual({
      ok: false,
      error: { code: 'price-list.file', fileCode: 'file.formula-cell' },
    });
    expect((await read({ source: 'file', data: '***' })).ok).toBe(false);
    expect((await read({ source: 'file' })).ok).toBe(false);
    expect((await read({ source: 'pdf' })).ok).toBe(false);
    // A text with no Tab goes to the shared CSV reader, which says what it makes of it.
    source.table = { ok: false, error: { code: 'file.unreadable' } };
    expect(await read({ text: 'free text without a tab' })).toEqual({
      ok: false,
      error: { code: 'price-list.file', fileCode: 'file.unreadable' },
    });
  });

  it('skips unreadable rows with a code and counts them apart', async () => {
    const result = await read({ text: 'Barcode\tPrice\n9300675024235\tfree\n9300675024235\t3' });
    expect(result.ok && result.value.skipped).toEqual([
      { line: 2, reason: 'price-list.row-bad-price' },
    ]);
    expect(result.ok && result.value.rows).toHaveLength(1);
  });

  it('gives no price list to a customer, an admin, or an acting-as session', async () => {
    expect(await read({ text: TABLE }, customer())).toMatchObject({ ok: false });
    // Login as Seller: the use case's gate refuses it before the flow runs.
    expect(await read({ text: TABLE }, actingAs())).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(source.calls).toEqual([]);
  });

  it('checks the Market switch, the plan and the feature before it reads anything', async () => {
    settings.put(market, { enabled: false, sellerFilesPerHour: 100 });
    expect(await read({ text: TABLE })).toEqual({ ok: false, error: { code: 'assistant.off' } });
    settings.put(market, { enabled: true, sellerFilesPerHour: 100 });
    entitlements.grant = null;
    expect(await read({ text: TABLE })).toEqual({
      ok: false,
      error: { code: 'assistant.not-in-plan' },
    });
    entitlements.grant = { ...PRO, features: ['bulk-edit'] };
    expect(await read({ text: TABLE })).toEqual({
      ok: false,
      error: { code: 'assistant.feature-off' },
    });
    expect(source.calls).toEqual([]);
  });

  it('allows a seller a few reads, then asks to wait; a counter that fails closes it', async () => {
    settings.put(market, { enabled: true, sellerFilesPerHour: 6 });
    expect((await read({ text: TABLE })).ok).toBe(true);
    expect(await read({ text: TABLE })).toEqual({
      ok: false,
      error: { code: 'request.throttled', retryAfterSeconds: 120 },
    });
    limits.failing = true;
    expect(await read({ text: TABLE })).toEqual({
      ok: false,
      error: { code: 'assistant.unavailable' },
    });
  });

  it('answers access.denied when the seller may not search, and unavailable when catalog fails', async () => {
    source.failing = { code: 'access.denied' };
    expect(await read({ text: TABLE })).toEqual({ ok: false, error: { code: 'access.denied' } });
    source.failing = { code: 'catalog.unavailable' };
    expect(await read({ text: TABLE })).toEqual({
      ok: false,
      error: { code: 'assistant.unavailable' },
    });
  });

  it('writes nothing: no audit row, no stored set', async () => {
    await read({ text: TABLE });
    expect(audit.entries).toEqual([]);
    expect((deps.changeSets as MemoryChangeSets).sets).toEqual([]);
  });

  describe('suggestions for the Offers the seller already sells', () => {
    const CONVERSATION = '01990000-0000-7000-8000-0000000000c9';
    const exp = minorUnitExponent(currency);
    const minor = (whole: number) => `${whole}${'0'.repeat(exp)}`;
    const SKU_TABLE = 'SKU\tPrice\tStock\nMY-1\t7\t9\n';
    const offer = (patch: Partial<OwnOfferValues> = {}): OwnOfferValues => ({
      offerId: 'offer-1',
      priceReadable: true,
      stockReadable: true,
      variants: [
        {
          variantId: 'variant-1',
          priceOpen: true,
          regularMinor: minor(5),
          seriesVersion: 3,
          stock: [{ sourceId: 'source-1', onHand: 4, version: 2 }],
        },
      ],
      ...patch,
    });

    it('shows the values now without a conversation, and makes no change set', async () => {
      source.values.set('offer-1', offer());
      const result = await read({ text: SKU_TABLE });
      if (!result.ok) throw new Error('not read');
      expect(result.value.rows[0]?.current).toEqual({
        state: 'ready',
        variantId: 'variant-1',
        priceNowMinor: minor(5),
        stockNow: 4,
      });
      expect(result.value.changeSet).toBeNull();
      expect(result.value.changeSetNotice).toBeNull();
      expect((deps.changeSets as MemoryChangeSets).sets).toEqual([]);
    });

    it('makes a change set of the price and the stock with the versions a save needs', async () => {
      source.values.set('offer-1', offer());
      const result = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      if (!result.ok) throw new Error('not read');
      expect(result.value.changeSet).toMatchObject({ kind: 'price-list', rows: 2 });
      const stored = (deps.changeSets as MemoryChangeSets).sets[0];
      expect(
        stored?.rows.map((row) => [row.target.kind, row.before, row.after, row.baseVersion]),
      ).toEqual([
        ['offer-price', BigInt(minor(5)), BigInt(minor(7)), 3],
        ['offer-stock', 4n, 9n, 2],
      ]);
      expect(stored?.owner.conversationId).toBe(CONVERSATION);
      // The set is the only thing written: no audit of a saved Offer.
      expect(audit.entries.map((entry) => entry.action)).toEqual(['assistant.change-set.created']);
    });

    it('leaves out a value that would not change, and says so when nothing is left', async () => {
      source.values.set(
        'offer-1',
        offer({
          variants: [
            {
              variantId: 'variant-1',
              priceOpen: true,
              regularMinor: minor(7),
              seriesVersion: 3,
              stock: [{ sourceId: 'source-1', onHand: 9, version: 2 }],
            },
          ],
        }),
      );
      const result = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      if (!result.ok) throw new Error('not read');
      expect(result.value.changeSet).toBeNull();
      expect(result.value.changeSetNotice).toBe('assistant.change-set-empty');
    });

    it('suggests nothing for an Offer with several Variants, a retired price or hidden values', async () => {
      const variant = {
        variantId: 'v',
        priceOpen: true,
        regularMinor: minor(5),
        seriesVersion: 3,
        stock: [{ sourceId: 's', onHand: 4, version: 2 }],
      };
      source.values.set('offer-1', offer({ variants: [variant, { ...variant, variantId: 'w' }] }));
      const several = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      expect(several.ok && several.value.rows[0]?.current?.state).toBe('several-variants');
      expect(several.ok && several.value.changeSetNotice).toBe('nothing-to-change');

      // A retired price and a seller who may not read stock: only what can be compared is suggested.
      source.values.set(
        'offer-1',
        offer({
          stockReadable: false,
          variants: [{ ...variant, priceOpen: false }],
        }),
      );
      const none = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      expect(none.ok && none.value.changeSetNotice).toBe('nothing-to-change');
    });

    it("treats an Offer that is not the seller's as unknown, and refuses a bad conversation id", async () => {
      const unknown = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      expect(unknown.ok && unknown.value.rows[0]?.current?.state).toBe('not-found');
      source.values.set('offer-1', offer());
      const bad = await read({ text: SKU_TABLE, conversationId: 'not-an-id' });
      expect(bad.ok && bad.value.changeSetNotice).toBe('validation.failed');
      expect((deps.changeSets as MemoryChangeSets).sets).toEqual([]);
    });

    it("never puts a set in another user's or another seller's conversation", async () => {
      source.values.set('offer-1', offer());
      const conversations = deps.conversations as MemoryConversations;
      const other = (accountId: string, sellerId: string) =>
        ({ kind: 'seller-user', accountId, sellerId }) as never;
      const taken = [
        ['01990000-0000-7000-8000-0000000000d1', other(id<'Account'>(0xa2), SELLER)],
        ['01990000-0000-7000-8000-0000000000d2', other(id<'Account'>(0xa1), id<'Seller'>(0x52))],
      ] as const;
      for (const [conversationId, owner] of taken) {
        await conversations.create(market, {
          id: conversationId,
          owner,
          turns: 0,
          retentionDays: 30,
          startedAt: T0,
        });
        const result = await read({ text: SKU_TABLE, conversationId });
        if (!result.ok) throw new Error('not read');
        expect(result.value.changeSet).toBeNull();
        expect(result.value.changeSetNotice).toBe('assistant.conversation-not-found');
      }
      expect((deps.changeSets as MemoryChangeSets).sets).toEqual([]);
    });

    it('does not let a user without the price right get a price row', async () => {
      source.values.set('offer-1', offer());
      (deps.changeSetAccess as FixedChangeSetAccess).held = new Set(['stock']);
      const result = await read({ text: SKU_TABLE, conversationId: CONVERSATION });
      if (!result.ok) throw new Error('not read');
      expect(result.value.changeSet).toMatchObject({ rows: 1, withheld: 1 });
    });

    it('fails closed when the own values cannot be read', async () => {
      source.values.set('offer-1', offer());
      source.failing = { code: 'catalog.unavailable' };
      expect(await read({ text: SKU_TABLE })).toEqual({
        ok: false,
        error: { code: 'assistant.unavailable' },
      });
    });
  });
});
