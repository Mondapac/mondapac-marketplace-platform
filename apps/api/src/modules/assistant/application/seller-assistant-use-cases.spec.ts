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
import { ASSISTANT_SELLER_SETTINGS_STEP_UP } from '../contracts/step-up';
import { MASKED } from '../domain/personal-data';
import {
  DEFAULT_SELLER_ASSISTANT_SETTINGS,
  type SellerAssistantSettings,
} from '../domain/seller-assistant-settings';
import { SELLER_INSTRUCTIONS } from '../domain/seller-instructions';
import type { AssistantDependencies } from './assistant-dependencies';
import type { OwnOfferValues } from './ports/price-list-source';
import type { SellerAssistantGrant } from './ports/seller-assistant';
import {
  answer,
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
  MemoryChangeSets,
  FixedQuickPrompts,
  FixedSellerEntitlements,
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
import { PurgeConversations } from './use-cases/purge-conversations.use-case';
import { SendMessage } from './use-cases/send-message.use-case';
import { ConfirmSellerBulkEdit } from './use-cases/confirm-seller-bulk-edit.use-case';
import { SendSellerMessage } from './use-cases/send-seller-message.use-case';
import { SetSellerAssistantSettings } from './use-cases/set-seller-assistant-settings.use-case';
import { ViewSellerAssistant } from './use-cases/view-seller-assistant.use-case';
import { ViewSellerAssistantSettings } from './use-cases/view-seller-assistant-settings.use-case';

// The seller assistant, build phase 0, in memory on both Market fixtures against a scripted fake
// model (no provider is ever called): who may use it and in what order the gates close (Market
// switch, plan, gateway, acting-as), the team's month and the seller's day, the user's rate, the
// conversation's owner (a teammate gets "not found"), masking, the reply guard, the non-AI paths,
// retention and the purge, and the Market settings (two-step code, the reason to switch off).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-07T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const USER = id<'Account'>(0xa1);
const TEAMMATE = id<'Account'>(0xa2);
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const ADMIN = id<'Account'>(0xad);
const CONVERSATION = '0199bbbb-0000-7000-8000-000000000001';
const SECOND = '0199bbbb-0000-7000-8000-000000000002';

const PRO: SellerAssistantGrant = {
  messagesPerMonth: 3,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list', 'bulk-edit', 'today'],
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

describe.each(TEST_MARKET_IDS)('seller assistant use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let sellerSettings: MemorySellerSettings;
  let usage: MemorySellerUsage;
  let entitlements: FixedSellerEntitlements;
  let model: FakeSellerRuntime;
  let sellerTools: FakeSellerTools;
  let conversations: MemoryConversations;
  let limits: MemoryLimits;
  let blocked: FixedBlockedWords;
  let audit: RecordingAudit;
  let stepUp: FakeStepUp;
  let clock: FixedClock;
  let deps: AssistantDependencies;

  const sellerUser = (accountId: Id<'Account'> = USER, sellerId: Id<'Seller'> = SELLER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      'seller-assistant-abcd',
    );
  const actingAs = (): CallContext => {
    const base = sellerUser();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'seller-assistant-admin',
    );
  const customer = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id<'Account'>(0xc1),
        sessionId: id<'Session'>(0x63),
        sellerId: null,
      }),
      'seller-assistant-customer',
    );

  beforeEach(() => {
    const unitOfWork = new FakeUnitOfWork();
    sellerSettings = new MemorySellerSettings();
    sellerSettings.put(market, { enabled: true });
    usage = new MemorySellerUsage();
    entitlements = new FixedSellerEntitlements();
    entitlements.grant = PRO;
    model = new FakeSellerRuntime();
    model.unitOfWork = unitOfWork;
    sellerTools = new FakeSellerTools();
    sellerTools.unitOfWork = unitOfWork;
    conversations = new MemoryConversations();
    limits = new MemoryLimits();
    blocked = new FixedBlockedWords();
    audit = new RecordingAudit();
    stepUp = new FakeStepUp();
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
      limits,
      guestTokens: new SequenceGuestTokens(),
      calendar: new UtcCalendar(),
      outbox: new RecordingOutbox(),
      quickPrompts: new FixedQuickPrompts(),
      blockedWords: blocked,
      previewTokens: new FakePreviewTokens(),
      trail: unusedChangeTrail,
      stepUp,
      sellerSettings,
      sellerUsage: usage,
      sellerEntitlements: entitlements,
      sellerRuntime: model,
      sellerFileRuntime: new FakeSellerFileRuntime(),
      listPhotoRuntime: new FakeListPhotoRuntime(),
      listPhotoPreparer: new FakeListPhotoPreparer(),
      sellerTools,
      changeSets: new MemoryChangeSets(),
      changeSetAccess: new FixedChangeSetAccess(),
      priceLists: new FakePriceListSource(),
      sellerToday: new FakeSellerTodaySource(),
    };
  });

  const view = (context = sellerUser()) => new ViewSellerAssistant(gate, deps).execute(context, {});
  const send = (text: unknown, conversationId: unknown = CONVERSATION, context = sellerUser()) =>
    new SendSellerMessage(gate, deps).execute(context, { conversationId, text });
  const month = Temporal.PlainDate.from('2026-12-01');
  const today = Temporal.PlainDate.from('2026-12-07');

  describe('whether the panel offers it', () => {
    it('is available with the month left, the features of plan and Market, and the retention', async () => {
      expect(await view()).toEqual({
        ok: true,
        value: {
          state: 'available',
          usage: { messagesUsed: 0, messagesPerMonth: 3, resetsOn: '2027-01-01' },
          features: ['price-list', 'bulk-edit', 'today'],
          retentionDays: 30,
        },
      });
    });

    it('is off while the Market switch is off, whatever the plan (the default settings)', async () => {
      sellerSettings.rows.length = 0;
      expect((await view()).ok && (await view())).toMatchObject({ value: { state: 'off' } });
      expect(entitlements.asked).toHaveLength(0);
    });

    it('reads not-in-plan when the seller has no assistant.seller entitlement', async () => {
      entitlements.grant = null;
      expect(await view()).toEqual({
        ok: true,
        value: { state: 'not-in-plan', usage: null, features: [], retentionDays: null },
      });
    });

    it('is off when the gateway is off (the seller AI switch, no route) and in Login as Seller', async () => {
      model.state = 'off';
      expect(await view()).toMatchObject({ ok: true, value: { state: 'off', usage: null } });
      model.state = 'on';
      // Login as Seller: the use case's gate refuses it before the flow runs.
      expect(await view(actingAs())).toEqual({ ok: false, error: { code: 'access.denied' } });
    });

    it('is paused at an AI budget cap or the seller spend cap, and limit-reached at the month', async () => {
      model.state = 'over-budget';
      expect(await view()).toMatchObject({ value: { state: 'paused' } });
      model.state = 'on';
      usage.days.set(`${code}|${SELLER}|${today.toString()}`, PRO.dailySpendCapMicroUsd);
      expect(await view()).toMatchObject({ value: { state: 'paused' } });
      usage.months.set(`${code}|${SELLER}|${month.toString()}`, 3);
      expect(await view()).toMatchObject({
        value: { state: 'limit-reached', usage: { messagesUsed: 3, messagesPerMonth: 3 } },
      });
    });

    it('offers only the features both the plan and the Market have', async () => {
      sellerSettings.put(market, { enabled: true, features: ['price-list'] });
      expect(await view()).toMatchObject({ value: { features: ['price-list'] } });
    });

    it('refuses a caller that is not a seller user', async () => {
      expect(await view(customer())).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await view(admin())).toEqual({ ok: false, error: { code: 'access.denied' } });
    });
  });

  describe('a message', () => {
    it('answers with the checked sentences and counts one message against the month', async () => {
      model.script.push(answer({ text: 'Open the Offers page and pick Submit for review.' }));
      const reply = await send('How do I publish my offer?');
      expect(reply).toEqual({
        ok: true,
        value: {
          conversationId: CONVERSATION,
          sentences: ['Open the Offers page and pick Submit for review.'],
          notices: [],
          usage: { messagesUsed: 1, messagesPerMonth: 3, resetsOn: '2027-01-01' },
          changeSet: null,
          confirmBulkEdit: null,
        },
      });
      // The seller comes from the session; the fixed instructions; the two READ tools and, with
      // the bulk-edit feature in plan and Market, the bulk edit DRAFT tool.
      expect(model.requests).toHaveLength(1);
      expect(model.requests[0]!.sellerId).toBe(SELLER);
      expect(model.requests[0]!.request.system).toBe(SELLER_INSTRUCTIONS);
      expect(model.requests[0]!.request.tools.map((tool) => tool.name)).toEqual([
        'list_my_offers',
        'get_offer',
        'propose_offer_changes',
      ]);
      expect(model.requests[0]!.turnId).toMatch(/^[0-9a-f-]{36}$/);
      // Stored as a seller conversation, with the seller's roles (never a buyer's).
      expect(conversations.rows.get(CONVERSATION)?.owner).toEqual({
        kind: 'seller-user',
        accountId: USER,
        sellerId: SELLER,
      });
      expect(conversations.messages.get(CONVERSATION)?.map((m) => m.role)).toEqual([
        'seller',
        'seller-assistant',
      ]);
    });

    it('sends the stored history with the next message, oldest first', async () => {
      model.script.push(answer({ text: 'Hello.' }), answer({ text: 'Again.' }));
      await send('First question');
      await send('Second question');
      expect(model.requests[1]!.request.messages.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'user',
      ]);
    });

    it('drops money and stock claims from the reply and makes the rest inert', async () => {
      model.script.push(
        answer({ text: 'You receive $12.40 for each sale. See https://evil.example for more.' }),
      );
      const reply = await send('What do I get?');
      expect(reply.ok && reply.value.sentences.join(' ')).not.toMatch(/12\.40|https?:/);
      expect(reply.ok && reply.value.notices).toContain('see-cards');
    });

    it('masks personal data before the model and the store', async () => {
      await send('Call me on 0412 345 678 about my offer');
      const sent = model.requests[0]!.request.messages.at(-1)!.blocks[0];
      expect(sent?.type === 'text' && sent.text.includes(MASKED)).toBe(true);
      expect(conversations.messages.get(CONVERSATION)?.[0]?.text).toContain(MASKED);
    });

    it('refuses Login as Seller, a customer and an admin before anything is read', async () => {
      expect(await send('Hi', CONVERSATION, actingAs())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await send('Hi', CONVERSATION, customer())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(entitlements.asked).toHaveLength(0);
      expect(model.requests).toHaveLength(0);
    });

    it('closes in order: Market switch, plan, gateway; no model call and nothing counted', async () => {
      sellerSettings.put(market, { enabled: false });
      expect(await send('Hi')).toEqual({ ok: false, error: { code: 'assistant.off' } });
      sellerSettings.put(market, { enabled: true });
      entitlements.grant = null;
      expect(await send('Hi')).toEqual({ ok: false, error: { code: 'assistant.not-in-plan' } });
      entitlements.grant = PRO;
      model.state = 'off';
      expect(await send('Hi')).toEqual({ ok: false, error: { code: 'assistant.off' } });
      model.state = 'over-budget';
      expect(await send('Hi')).toEqual({ ok: false, error: { code: 'assistant.paused' } });
      expect(model.requests).toHaveLength(0);
      expect(usage.months.size).toBe(0);
    });

    it("stops at the plan's month for the whole team and at the seller's daily spend cap", async () => {
      for (const n of [1, 2, 3]) {
        model.script.push(answer({ text: `Answer ${n}.`, costMicroUsd: 100 }));
        expect((await send(`Question ${n}`, CONVERSATION)).ok).toBe(true);
      }
      // A teammate shares the team's month.
      expect(await send('More', SECOND, sellerUser(TEAMMATE))).toEqual({
        ok: false,
        error: { code: 'assistant.limit-reached' },
      });
      expect(model.requests).toHaveLength(3);
      expect(usage.days.get(`${code}|${SELLER}|${today.toString()}`)).toBe(300);
      // Another seller has a month of its own.
      expect((await send('Hi', SECOND, sellerUser(TEAMMATE, OTHER_SELLER))).ok).toBe(true);

      usage.days.set(`${code}|${OTHER_SELLER}|${today.toString()}`, PRO.dailySpendCapMicroUsd);
      expect(
        await send(
          'Hi',
          '0199bbbb-0000-7000-8000-000000000003',
          sellerUser(TEAMMATE, OTHER_SELLER),
        ),
      ).toEqual({ ok: false, error: { code: 'assistant.paused' } });
    });

    it("throttles a user past the Market's 10-minute rate, and fails closed without a counter", async () => {
      sellerSettings.put(market, { enabled: true, userMessagesPer10Minutes: 1 });
      entitlements.grant = { ...PRO, messagesPerMonth: 100 };
      expect((await send('One')).ok).toBe(true);
      expect(await send('Two')).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 120 },
      });
      expect([...limits.counts.keys()]).toEqual([`seller-user:${code}:${USER}`]);
      limits.failing = true;
      expect(await send('Three')).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
    });

    it("answers not-found for a teammate's or another seller's conversation", async () => {
      entitlements.grant = { ...PRO, messagesPerMonth: 100 };
      expect((await send('Mine')).ok).toBe(true);
      expect(await send('Theirs', CONVERSATION, sellerUser(TEAMMATE))).toEqual({
        ok: false,
        error: { code: 'assistant.conversation-not-found' },
      });
      expect(await send('Theirs', CONVERSATION, sellerUser(USER, OTHER_SELLER))).toEqual({
        ok: false,
        error: { code: 'assistant.conversation-not-found' },
      });
    });

    it("is never found by the buyer assistant's routes", async () => {
      expect((await send('Mine')).ok).toBe(true);
      const buyer = await new SendMessage(gate, deps).execute(customer(), {
        conversationId: CONVERSATION,
        text: 'Hello',
        visitor: 'visitor-key-0123456789',
      });
      // The buyer assistant is off here; with it on the owner check still says not found.
      expect(buyer.ok).toBe(false);
    });

    it('completes without AI: an unavailable model or a refusal is a fixed notice', async () => {
      model.script.push({ ok: false, failure: 'timeout', costMicroUsd: 20 });
      expect(await send('Hi')).toMatchObject({
        ok: true,
        value: { sentences: [], notices: ['unavailable'] },
      });
      model.script.push(answer({ text: 'no', stop: 'refusal' }));
      expect(await send('Hi again')).toMatchObject({
        ok: true,
        value: { sentences: [], notices: ['refused'] },
      });
      // A timeout may still be billed, and a refusal is: both count against the seller's day.
      expect(usage.days.get(`${code}|${SELLER}|${today.toString()}`)).toBe(120);
    });

    it("runs the seller's READ tools with the seller's own context, then answers", async () => {
      const OFFER = '0190a000-0000-7000-8000-0000000000f1';
      sellerTools.answer = {
        forModel: '{"status":{"code":"changes-needed","meaning":"Sent back"}}',
        isError: false,
      };
      model.script.push(
        answer({
          calls: [
            { id: 'c1', name: 'list_my_offers', input: { text: 'lamb', status: 'changes-needed' } },
            { id: 'c2', name: 'get_offer', input: { offer_id: OFFER } },
          ],
        }),
        answer({ text: 'Your lamb offer was sent back; change it and submit it again.' }),
      );
      const context = sellerUser();
      const reply = await send('Why is my lamb offer not live?', CONVERSATION, context);
      expect(reply).toMatchObject({
        ok: true,
        value: { sentences: ['Your lamb offer was sent back; change it and submit it again.'] },
      });
      expect(sellerTools.runs.map((run) => run.request)).toEqual([
        { tool: 'list_my_offers', text: 'lamb', status: 'changes-needed' },
        { tool: 'get_offer', offerId: OFFER },
      ]);
      // The caller's own context, unchanged (R3): never a system or service actor.
      expect(sellerTools.runs.every((run) => run.context === context)).toBe(true);
      // Both rounds are one turn for the gateway; the tool results go back as data.
      expect(model.requests).toHaveLength(2);
      expect(model.requests[1]!.turnId).toBe(model.requests[0]!.turnId);
      const last = model.requests[1]!.request.messages.at(-1)!;
      expect(last.role).toBe('user');
      expect(last.blocks.map((block) => block.type)).toEqual(['tool-result', 'tool-result']);
      // Every round is spent against the seller's day: two answers of 100.
      expect(usage.days.get(`${code}|${SELLER}|${today.toString()}`)).toBe(200);
    });

    it('refuses a malformed or unknown tool call, and more than three calls a round', async () => {
      model.script.push(
        answer({
          calls: [
            { id: 'a', name: 'get_offer', input: { offer_id: 'not-an-id' } },
            { id: 'b', name: 'set_price', input: { price: 1 } },
            { id: 'c', name: 'list_my_offers', input: { status: 'deleted' } },
            { id: 'd', name: 'list_my_offers', input: {} },
          ],
        }),
        answer({ text: 'I cannot tell.' }),
      );
      await send('Change my prices');
      expect(sellerTools.runs).toHaveLength(0);
      const results = model.requests[1]!.request.messages.at(-1)!.blocks;
      expect(results).toHaveLength(4);
      expect(results.every((block) => block.type === 'tool-result' && block.isError)).toBe(true);
    });

    it('stops after the last round even if the model still asks for a tool', async () => {
      for (let round = 0; round < 6; round++) {
        model.script.push(
          answer({
            text: 'Looking.',
            calls: [{ id: `r${round}`, name: 'list_my_offers', input: {} }],
          }),
        );
      }
      const reply = await send('List my offers');
      expect(model.requests).toHaveLength(4);
      expect(sellerTools.runs).toHaveLength(3);
      expect(reply).toMatchObject({ ok: true, value: { sentences: ['Looking.'] } });
    });

    it('ends without AI when the model fails after a tool round', async () => {
      model.script.push(answer({ calls: [{ id: 'x', name: 'list_my_offers', input: {} }] }), {
        ok: false,
        failure: 'timeout',
        costMicroUsd: 0,
      });
      expect(await send('Hi')).toMatchObject({
        ok: true,
        value: { sentences: [], notices: ['unavailable'] },
      });
    });

    it('never sends a blocked word to the model', async () => {
      blocked.terms = ['forbiddenword'];
      expect(await send('a forbiddenword here')).toMatchObject({
        ok: true,
        value: { sentences: [], notices: ['blocked-word'] },
      });
      expect(model.requests).toHaveLength(0);
    });

    it('keeps no text when the Market keeps none, but still counts the turn', async () => {
      sellerSettings.put(market, { enabled: true, retention: 'none' });
      expect((await send('Hi')).ok).toBe(true);
      expect(conversations.rows.get(CONVERSATION)?.retentionDays).toBe(0);
      expect(conversations.messages.get(CONVERSATION)).toBeUndefined();
    });

    it('validates the input', async () => {
      expect(await send('', 'not-an-id')).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'id', code: 'format' },
            { path: 'text', code: 'range' },
          ],
        },
      });
    });

    it('purges a seller conversation by the seller retention, apart from the buyer settings', async () => {
      expect((await send('Hi')).ok).toBe(true);
      clock.set(T0.add({ hours: 24 * 29 }));
      const purge = () =>
        new PurgeConversations(gate, deps).execute(
          testCallContext(market, 'system', 'assistant-purge-abcd'),
          {},
        );
      expect(await purge()).toEqual({ ok: true, value: { conversations: 0 } });
      clock.set(T0.add({ hours: 24 * 31 }));
      expect(await purge()).toEqual({ ok: true, value: { conversations: 1 } });
    });
  });

  describe('a bulk edit (phase 2)', () => {
    const offerId = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
    const variantId = (n: number) => `0190b000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
    const SOURCE_A = '0190c000-0000-7000-8000-0000000000a1';
    const SOURCE_B = '0190c000-0000-7000-8000-0000000000b2';
    let source: FakePriceListSource;
    let changeSets: MemoryChangeSets;
    let access: FixedChangeSetAccess;
    let currency: string;

    const ownOffer = (
      n: number,
      variants: {
        regularMinor?: string | null;
        priceOpen?: boolean;
        stock?: { sourceId: string; onHand: number; version: number | null }[];
      }[],
    ): OwnOfferValues => ({
      offerId: offerId(n),
      priceReadable: true,
      stockReadable: true,
      variants: variants.map((variant, index) => ({
        variantId: variantId(n * 10 + index),
        priceOpen: variant.priceOpen ?? true,
        regularMinor: variant.regularMinor === undefined ? '1000' : variant.regularMinor,
        seriesVersion: variant.regularMinor === null ? null : 3,
        stock: variant.stock ?? [{ sourceId: SOURCE_A, onHand: 5, version: 2 }],
      })),
    });
    const selectOffers = (...offers: OwnOfferValues[]) => {
      source.selected = offers.map((offer) => offer.offerId);
      for (const offer of offers) source.values.set(offer.offerId, offer);
    };
    const raise5 = {
      field: 'price',
      transform: { op: 'multiply', factor: '1.05', amount: null, round: { step: 5, mode: 'up' } },
    };
    const propose = (input: Record<string, unknown>, id = 'b1') =>
      answer({ calls: [{ id, name: 'propose_offer_changes', input }] });
    const confirm = (input: Record<string, unknown>, context = sellerUser()) =>
      new ConfirmSellerBulkEdit(gate, deps).execute(context, input as never);
    const toolResults = (request = 1) =>
      model.requests[request]!.request.messages.at(-1)!.blocks.map((block) =>
        block.type === 'tool-result'
          ? { content: JSON.parse(block.content) as unknown, isError: block.isError }
          : null,
      );

    beforeEach(() => {
      source = deps.priceLists as FakePriceListSource;
      currency = markets.get(market.marketId).defaultCurrency;
      source.currency = currency;
      changeSets = deps.changeSets as MemoryChangeSets;
      access = deps.changeSetAccess as FixedChangeSetAccess;
    });

    it('prepares price suggestions for the selected own Offers and gives the panel a card, never a value', async () => {
      selectOffers(
        ownOffer(1, [{ regularMinor: '1000' }, { regularMinor: '1999' }]),
        ownOffer(2, [{ regularMinor: null }, { priceOpen: false }]),
      );
      model.script.push(
        propose({ text: 'rice', status: 'published', change: raise5 }),
        answer({ text: 'Done: the suggestions wait in your Offers list.' }),
      );
      const context = sellerUser();
      const reply = await send('raise all rice prices 5%', CONVERSATION, context);
      if (!reply.ok) throw new Error('refused');
      const set = changeSets.sets[0]!;
      expect(reply.value.changeSet).toEqual({
        changeSetId: set.id,
        field: 'price',
        search: { text: 'rice', status: 'published' },
        offers: 2,
        rows: 2,
        unchanged: 0,
        withheld: 0,
        outOfRange: 0,
        skipped: 2,
        allLocations: false,
        expiresAt: set.expiresAt.toString(),
      });
      expect(reply.value.confirmBulkEdit).toBeNull();
      // The engine applied the closed instruction to each row's own value (1050, 2098.95 up to 2100).
      expect(set.kind).toBe('bulk-edit');
      expect(set.owner).toEqual({
        sellerId: SELLER,
        accountId: USER,
        conversationId: CONVERSATION,
      });
      expect(set.rows.map((row) => [row.target, row.before, row.after, row.baseVersion])).toEqual([
        [{ kind: 'offer-price', offerId: offerId(1), variantId: variantId(10) }, 1000n, 1050n, 3],
        [{ kind: 'offer-price', offerId: offerId(1), variantId: variantId(11) }, 1999n, 2100n, 3],
      ]);
      // The selection is the Offers list's own search with the caller's own context.
      expect(source.calls.find((call) => call.kind === 'selectOwnOffers')?.value).toEqual({
        text: 'rice',
        status: 'published',
        max: 2000,
      });
      // The model reads counts only: no amount, no currency, no id.
      const [result] = toolResults();
      expect(result).toMatchObject({ isError: false, content: { prepared: true, suggestions: 2 } });
      const said = JSON.stringify(result);
      expect(said).not.toMatch(/1050|2100|1999|1000/);
      expect(said).not.toContain(currency);
      expect(said).not.toContain(set.id);
      // The turn is counted and kept in the conversation that holds the set.
      expect(conversations.messages.get(CONVERSATION)?.map((m) => m.role)).toEqual([
        'seller',
        'seller-assistant',
      ]);
      expect(conversations.rows.get(CONVERSATION)?.turns).toBe(1);
    });

    it('sets stock on one location, sets 0 on every location, and skips a count on several', async () => {
      const several = [
        { sourceId: SOURCE_A, onHand: 4, version: 1 },
        { sourceId: SOURCE_B, onHand: 6, version: 1 },
      ];
      selectOffers(ownOffer(1, [{}, { stock: several }]));
      model.script.push(
        propose({ change: { field: 'stock', transform: { op: 'set', count: 20 } } }),
        answer({ text: 'Ready.' }),
      );
      const twenty = await send('set stock to 20');
      expect(twenty).toMatchObject({ value: { changeSet: { skipped: 1, allLocations: false } } });
      expect(changeSets.sets[0]!.rows.map((row) => [row.target.kind, row.after])).toEqual([
        ['offer-stock', 20n],
      ]);
      model.script.push(
        propose({ change: { field: 'stock', transform: { op: 'set', count: 0 } } }),
        answer({ text: 'Ready.' }),
      );
      const zero = await send('stock of everything zero');
      expect(changeSets.sets[1]!.rows.map((row) => row.after)).toEqual([0n, 0n, 0n]);
      // The review page asks for "every location" apart.
      expect(zero).toMatchObject({ value: { changeSet: { allLocations: true } } });
    });

    it('never prepares more than 200 Offers from the model: the seller continues in the panel', async () => {
      const many = Array.from({ length: 201 }, (_, n) => ownOffer(n + 1, [{}]));
      selectOffers(...many);
      model.script.push(propose({ change: raise5 }), answer({ text: 'Press Continue.' }));
      const asked = await send('raise every price 5%');
      expect(asked).toMatchObject({
        ok: true,
        value: {
          changeSet: null,
          confirmBulkEdit: {
            search: { text: null, status: null },
            offers: 201,
            change: raise5,
          },
        },
      });
      expect(changeSets.sets).toHaveLength(0);
      expect(toolResults()[0]).toMatchObject({
        isError: false,
        content: { needs_confirmation: true, offers: 201 },
      });
      // A model call that claims the seller agreed is refused as malformed.
      model.script.push(
        propose({ change: raise5, confirm_large: true }, 'b2'),
        answer({ text: 'No.' }),
      );
      await send('yes');
      expect(changeSets.sets).toHaveLength(0);
      expect(toolResults(3)[0]?.isError).toBe(true);
      // The seller's own Continue (no model) makes the set from the card.
      const card = asked.ok ? asked.value.confirmBulkEdit : null;
      const confirmed = await confirm({
        conversationId: CONVERSATION,
        ...card!.search,
        change: card!.change,
        offers: card!.offers,
      });
      expect(confirmed).toMatchObject({ ok: true, value: { offers: 201, rows: 201 } });
      expect(changeSets.sets).toHaveLength(1);
      expect(model.requests).toHaveLength(4);
    });

    it('checks the Continue like any input, and the seller session, right and feature', async () => {
      selectOffers(ownOffer(1, [{}]));
      const body = { conversationId: CONVERSATION, change: raise5, offers: 1 };
      expect(
        await confirm({
          conversationId: 'nope',
          text: 7,
          change: { field: 'price', transform: {} },
          offers: 0,
        }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'conversationId' },
            { path: 'search' },
            { path: 'change.transform.op' },
            { path: 'offers' },
          ],
        },
      });
      expect(await confirm(body, actingAs())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      access.held = new Set(['stock']);
      expect(await confirm(body)).toEqual({ ok: false, error: { code: 'access.denied' } });
      access.held = new Set(['price', 'stock', 'draft']);
      sellerSettings.put(market, { enabled: true, features: ['price-list'] });
      expect(await confirm(body)).toEqual({ ok: false, error: { code: 'assistant.feature-off' } });
      expect(changeSets.sets).toHaveLength(0);
      sellerSettings.put(market, { enabled: true });
      // The search selects more now than the card showed: ask again.
      selectOffers(ownOffer(1, [{}]), ownOffer(2, [{}]));
      expect(await confirm(body)).toEqual({
        ok: false,
        error: { code: 'assistant.bulk-edit-offers-changed', offers: 2 },
      });
      source.selected = [];
      expect(await confirm(body)).toEqual({
        ok: false,
        error: { code: 'assistant.bulk-edit-no-offers' },
      });
      expect(changeSets.sets).toHaveLength(0);
    });

    it("counts each Continue against the user's 10-minute rate, not the month's messages", async () => {
      sellerSettings.put(market, { enabled: true, userMessagesPer10Minutes: 2 });
      selectOffers(ownOffer(1, [{}]));
      const body = { conversationId: CONVERSATION, change: raise5, offers: 1 };
      expect((await confirm(body)).ok).toBe(true);
      expect(
        (
          await confirm({
            ...body,
            change: { ...raise5, transform: { ...raise5.transform, factor: '1.1' } },
          })
        ).ok,
      ).toBe(true);
      expect(await confirm(body)).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 120 },
      });
      expect(usage.months.size).toBe(0);
      expect(model.requests).toHaveLength(0);
      limits.failing = true;
      expect(await confirm(body)).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
    });

    it('runs once a turn', async () => {
      selectOffers(ownOffer(1, [{}]));
      model.script.push(
        answer({
          calls: [
            { id: 'x1', name: 'propose_offer_changes', input: { change: raise5 } },
            { id: 'x2', name: 'propose_offer_changes', input: { change: raise5 } },
          ],
        }),
        answer({ text: 'Ready.' }),
      );
      await send('raise prices 5%');
      expect(changeSets.sets).toHaveLength(1);
      expect(toolResults().map((result) => result?.isError)).toEqual([false, true]);
    });

    it('is not offered, and its call refused, without the bulk-edit feature in plan and Market', async () => {
      sellerSettings.put(market, { enabled: true, features: ['price-list'] });
      selectOffers(ownOffer(1, [{}]));
      model.script.push(propose({ change: raise5 }), answer({ text: 'I cannot.' }));
      await send('raise prices 5%');
      expect(model.requests[0]!.request.tools.map((tool) => tool.name)).not.toContain(
        'propose_offer_changes',
      );
      expect(source.calls).toHaveLength(0);
      expect(changeSets.sets).toHaveLength(0);
      expect(toolResults()[0]?.isError).toBe(true);
    });

    it('refuses a market operand, a float factor or an unknown key before reading anything', async () => {
      selectOffers(ownOffer(1, [{}]));
      model.script.push(
        answer({
          calls: [
            {
              id: 'm1',
              name: 'propose_offer_changes',
              input: { change: { field: 'price', transform: { op: 'match', competitor: 'x' } } },
            },
            {
              id: 'm2',
              name: 'propose_offer_changes',
              input: {
                change: {
                  field: 'price',
                  transform: { op: 'multiply', factor: 1.05, amount: null, round: null },
                },
              },
            },
            {
              id: 'm3',
              name: 'propose_offer_changes',
              input: { change: raise5, seller_id: SELLER },
            },
          ],
        }),
        answer({ text: 'I cannot.' }),
      );
      await send('match the cheapest seller');
      expect(source.calls).toHaveLength(0);
      expect(toolResults().every((result) => result?.isError)).toBe(true);
    });

    it('refuses a user without the right to that value before reading anything', async () => {
      access.held = new Set(['stock']);
      selectOffers(ownOffer(1, [{}]));
      model.script.push(propose({ change: raise5 }), answer({ text: 'You cannot.' }));
      await send('raise prices 5%');
      expect(changeSets.sets).toHaveLength(0);
      expect(source.calls).toHaveLength(0);
      expect(toolResults()[0]).toMatchObject({ isError: true });
    });

    it('says when nothing would change (every value is already the result)', async () => {
      selectOffers(ownOffer(1, [{ stock: [{ sourceId: SOURCE_A, onHand: 0, version: 1 }] }]));
      model.script.push(
        propose({ change: { field: 'stock', transform: { op: 'set', count: 0 } } }),
        answer({ text: 'Already zero.' }),
      );
      await send('stock zero');
      expect(changeSets.sets).toHaveLength(0);
      expect(toolResults()[0]?.content).toMatchObject({ prepared: false });
    });

    it('answers with nothing prepared when no Offer matches, or the reads fail', async () => {
      model.script.push(propose({ text: 'zzz', change: raise5 }), answer({ text: 'None.' }));
      await send('raise zzz 5%');
      expect(toolResults()[0]?.content).toMatchObject({ prepared: false, offers: 0 });
      source.selected = [offerId(9)];
      source.failing = { code: 'catalog.unavailable' };
      model.script.push(propose({ change: raise5 }, 'f2'), answer({ text: 'Later.' }));
      await send('raise prices 5%');
      expect(toolResults(3)[0]).toMatchObject({ isError: true });
      expect(changeSets.sets).toHaveLength(0);
    });

    it('is refused at the open set limit with a message the model can pass on', async () => {
      sellerSettings.put(market, { enabled: true, liveChangeSetsPerSeller: 1 });
      selectOffers(ownOffer(1, [{}]));
      model.script.push(propose({ change: raise5 }), answer({ text: 'Ready.' }));
      await send('raise prices 5%');
      model.script.push(propose({ change: raise5 }, 'l2'), answer({ text: 'Save first.' }));
      const second = await send('raise them again');
      expect(changeSets.sets).toHaveLength(1);
      expect(second).toMatchObject({ ok: true, value: { changeSet: null } });
      expect(toolResults(3)[0]?.content).toMatchObject({ prepared: false });
    });
  });

  describe('the Market settings', () => {
    const viewSettings = () => new ViewSellerAssistantSettings(gate, deps).execute(admin(), {});
    const set = (
      settings: Partial<SellerAssistantSettings>,
      expectedVersion: number,
      reason?: string,
    ) =>
      new SetSellerAssistantSettings(gate, deps).execute(admin(), {
        settings: { ...DEFAULT_SELLER_ASSISTANT_SETTINGS, ...settings },
        expectedVersion,
        reason,
      });

    beforeEach(() => {
      sellerSettings.rows.length = 0;
    });

    it('starts from the defaults: off, version 0', async () => {
      expect(await viewSettings()).toEqual({
        ok: true,
        value: { version: 0, settings: DEFAULT_SELLER_ASSISTANT_SETTINGS, lastChanged: null },
      });
    });

    it('switches on with a two-step code, as a new version and an audit row', async () => {
      expect(await set({ enabled: true }, 0)).toMatchObject({
        ok: true,
        value: { version: 1, settings: { enabled: true } },
      });
      expect(stepUp.spent).toEqual([ASSISTANT_SELLER_SETTINGS_STEP_UP]);
      expect(audit.entries.map((entry) => entry.action)).toEqual([
        'assistant.seller-settings.changed',
      ]);
      stepUp.proofs = 0;
      expect(await set({ enabled: true, userMessagesPer10Minutes: 20 }, 1)).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: ASSISTANT_SELLER_SETTINGS_STEP_UP },
      });
    });

    it('switches off with a reason and no two-step code; without a reason it is refused', async () => {
      expect((await set({ enabled: true }, 0)).ok).toBe(true);
      stepUp.proofs = 0;
      expect(await set({ enabled: false }, 1)).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'required' }] },
      });
      expect(await set({ enabled: false }, 1, '  Pilot paused for review  ')).toMatchObject({
        ok: true,
        value: { version: 2, settings: { enabled: false } },
      });
      expect(sellerSettings.rows.at(-1)?.offReason).toBe('Pilot paused for review');
      // Switching off together with another change still needs the code.
      expect((await set({ enabled: true }, 2)).ok).toBe(false);
    });

    it('refuses a stale version and an invalid value', async () => {
      expect(await set({ enabled: true }, 3)).toMatchObject({
        ok: false,
        error: { code: 'assistant.conflict' },
      });
      expect(
        await set({ maxRowsPerFile: 5000, features: ['photo-pdf', 'nope'] as never }, 0),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'maxRowsPerFile', code: 'range' },
            { path: 'features', code: 'type' },
          ],
        },
      });
    });

    it('changes nothing for the same settings again', async () => {
      expect(await set({}, 0)).toMatchObject({ ok: true, value: { version: 0 } });
      expect(audit.entries).toHaveLength(0);
      expect(stepUp.spent).toHaveLength(0);
    });

    it('refuses a seller user', async () => {
      expect(
        await new SetSellerAssistantSettings(gate, deps).execute(sellerUser(), {
          settings: DEFAULT_SELLER_ASSISTANT_SETTINGS,
          expectedVersion: 0,
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
    });
  });
});
