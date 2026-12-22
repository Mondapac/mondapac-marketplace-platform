import { unusedChangeTrail } from '../../../../test/support/change-trail-fakes';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { DEFAULT_ASSISTANT_SETTINGS, type AssistantSettings } from '../domain/assistant-settings';
import { LIST_PHOTO_INSTRUCTIONS } from './list-photo-reader';
import type { AssistantDependencies } from './assistant-dependencies';
import type {
  AssistantSettingsRecord,
  AssistantSettingsRepository,
} from './ports/assistant-settings.repository';
import {
  answer,
  FakeInsights,
  FakeListPhotoPreparer,
  FakeListPhotoRuntime,
  FakePreviewTokens,
  FakeRuntime,
  FakeTools,
  FixedBlockedWords,
  FixedQuickPrompts,
  MemoryConversations,
  MemoryFeedback,
  MemoryLimits,
  MemorySpend,
  RecordingOutbox,
  SequenceGuestTokens,
  UtcCalendar,
  noSellerAssistant,
} from './testing/assistant-fakes';
import { ReadGuestListPhoto } from './use-cases/read-guest-list-photo.use-case';
import { ReadListPhoto } from './use-cases/read-list-photo.use-case';
import { viewStorefrontAssistant } from './settings-flow';

// A buyer's photo of a shopping list (stage 3, S3-B2) in memory on both Market fixtures, against a
// scripted fake model and a fake photo preparer: who may send one, the switches, the hourly limits
// per account, origin and guest token, the gateway's status, the photo's own refusals before any
// model call, the strict reading of the answer, the non-AI paths, and nothing stored.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T15:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xc1);
const VISITOR = 'visitor-key-0123456789';
/** A tiny base64 payload; the fake preparer decides whether it is a photo. */
const PHOTO = Buffer.from('a photo of list').toString('base64');
const GUEST_TOKEN = 'guest-token-0000000000000000000000000000001';

class OneSettings implements AssistantSettingsRepository {
  current: AssistantSettings | null = null;
  latest(): Promise<AssistantSettingsRecord | null> {
    return Promise.resolve(
      this.current === null ? null : { version: 1, settings: this.current, changedAt: T0 },
    );
  }
  append() {
    return Promise.resolve(false);
  }
}

const photosOn = (overrides: Partial<AssistantSettings> = {}): AssistantSettings => ({
  ...DEFAULT_ASSISTANT_SETTINGS,
  enabled: true,
  audience: 'all',
  basketProposals: true,
  listPhotos: true,
  ...overrides,
});

const LIST = JSON.stringify({
  items: [
    { text: 'Basmati rice', quantity: 2, unit: 'kg', confidence: 'high' },
    { text: 'شیر', quantity: 1, unit: 'L', confidence: 'high' },
    { text: 'Eggs', quantity: 12, unit: null, confidence: 'low' },
  ],
});

describe.each(TEST_MARKET_IDS)('assistant list photo use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let settings: OneSettings;
  let runtime: FakeRuntime;
  let reader: FakeListPhotoRuntime;
  let preparer: FakeListPhotoPreparer;
  let limits: MemoryLimits;
  let conversations: MemoryConversations;
  let spend: MemorySpend;
  let deps: AssistantDependencies;

  const customer = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: CUSTOMER,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'assistant-photo-abcd',
    );
  const seller = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x62),
        sellerId: id<'Seller'>(0x51),
      }),
      'assistant-photo-seller',
    );

  beforeEach(() => {
    settings = new OneSettings();
    settings.current = photosOn();
    const unitOfWork = new FakeUnitOfWork();
    runtime = new FakeRuntime();
    runtime.unitOfWork = unitOfWork;
    reader = new FakeListPhotoRuntime();
    reader.unitOfWork = unitOfWork;
    for (let n = 0; n < 5; n++) reader.script.push(answer({ text: LIST }));
    preparer = new FakeListPhotoPreparer();
    limits = new MemoryLimits();
    conversations = new MemoryConversations();
    spend = new MemorySpend();
    deps = {
      unitOfWork,
      settings,
      runtime,
      audit: { record: () => Promise.resolve() },
      clock: new FixedClock(T0),
      conversations,
      feedback: new MemoryFeedback(conversations),
      insights: new FakeInsights(),
      spend,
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
      ...noSellerAssistant(),
      listPhotoRuntime: reader,
      listPhotoPreparer: preparer,
    };
  });

  const asCustomer = (data: unknown = PHOTO, context = customer()) =>
    new ReadListPhoto(gate, deps).execute(context, { data, visitor: VISITOR });
  const asGuest = (
    token: string | null = GUEST_TOKEN,
    origin: string | null = '203.0.113.7',
    data: unknown = PHOTO,
  ) =>
    new ReadGuestListPhoto(gate, deps).execute(testCallContext(market, 'anonymous'), {
      data,
      visitor: VISITOR,
      token,
      origin,
    });

  describe('reading a photo', () => {
    it('answers the lines read, in order, with "not sure" kept, and stores nothing', async () => {
      const read = await asCustomer();
      expect(read).toEqual({
        ok: true,
        value: {
          items: [
            { text: 'Basmati rice', quantity: 2, unit: 'kg', confidence: 'high' },
            { text: 'شیر', quantity: 1, unit: 'L', confidence: 'high' },
            { text: 'Eggs', quantity: 12, unit: null, confidence: 'low' },
          ],
          truncated: false,
        },
      });
      // Only the prepared pixels reach the model, with the fixed instructions and no tools.
      expect(preparer.given).toHaveLength(1);
      const request = reader.requests[0]!;
      expect(request.system).toBe(LIST_PHOTO_INSTRUCTIONS);
      expect(request.tools).toEqual([]);
      expect(request.messages).toHaveLength(1);
      expect(request.messages[0]!.blocks[0]).toEqual({
        type: 'media',
        mediaType: 'image/jpeg',
        data: Buffer.from('prepared-jpeg').toString('base64'),
        pages: 1,
      });
      // No conversation is started or written, and the chat runtime was never called to run.
      expect(conversations.rows.size).toBe(0);
      expect(runtime.requests).toHaveLength(0);
    });

    it('answers a guest too, counted per origin and per guest token', async () => {
      const read = await asGuest();
      expect(read.ok).toBe(true);
      expect([...limits.counts.keys()].every((key) => key.startsWith('photo|'))).toBe(true);
      expect([...limits.counts.keys()].map((key) => key.split(':')[0])).toEqual([
        'photo|origin',
        'photo|guest',
      ]);
    });

    it('refuses a seller on the customer route', async () => {
      expect(await asCustomer(PHOTO, seller())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(reader.requests).toHaveLength(0);
    });
  });

  describe('switches (R8)', () => {
    it.each([
      ['the assistant is off', { enabled: false }, 'assistant.off'],
      ['the visitor is not in the rollout', { audience: 'internal' as const }, 'assistant.off'],
      ['"Read photo of a list" is off', { listPhotos: false }, 'assistant.photo-off'],
      ['basket proposals are off', { basketProposals: false }, 'assistant.photo-off'],
      ['the customer limit is 0', { customerPhotoLimit: 0 }, 'assistant.photo-off'],
    ])('refuses when %s, before any model call', async (_name, overrides, codeOf) => {
      settings.current = photosOn(overrides);
      expect(await asCustomer()).toEqual({ ok: false, error: { code: codeOf } });
      expect(preparer.given).toHaveLength(0);
      expect(reader.requests).toHaveLength(0);
    });

    it('is off with the defaults (no row saved yet)', async () => {
      settings.current = null;
      expect(await asCustomer()).toEqual({ ok: false, error: { code: 'assistant.off' } });
    });

    it('asks a guest to sign in when the Market allows customers only', async () => {
      settings.current = photosOn({ users: 'customers-only' });
      expect(await asGuest()).toEqual({ ok: false, error: { code: 'assistant.sign-in-required' } });
    });

    it('refuses a guest when the guest limit is 0', async () => {
      settings.current = photosOn({ guestPhotoLimit: 0 });
      expect(await asGuest()).toEqual({ ok: false, error: { code: 'assistant.photo-off' } });
    });

    it.each([
      ['the chat is paused by a cap', 'chat', 'over-budget', 'assistant.paused'],
      ['the chat is off at the gateway', 'chat', 'off', 'assistant.off'],
      ['the reader is paused by a cap', 'reader', 'over-budget', 'assistant.paused'],
      ['the reader is off at the gateway', 'reader', 'off', 'assistant.photo-off'],
    ] as const)('refuses when %s', async (_name, which, state, codeOf) => {
      if (which === 'chat') {
        if (state === 'over-budget') runtime.overBudget = true;
        else runtime.routed = false;
      } else reader.state = state;
      expect(await asCustomer()).toEqual({ ok: false, error: { code: codeOf } });
      expect(reader.requests).toHaveLength(0);
    });
  });

  describe('limits', () => {
    it('allows the customer limit an hour, then answers throttled with the retry', async () => {
      settings.current = photosOn({ customerPhotoLimit: 2 });
      expect((await asCustomer()).ok).toBe(true);
      expect((await asCustomer()).ok).toBe(true);
      expect(await asCustomer()).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 120 },
      });
      expect(reader.requests).toHaveLength(2);
    });

    it('counts a guest without a cookie by origin alone, and never without an origin', async () => {
      settings.current = photosOn({ guestPhotoLimit: 1 });
      expect((await asGuest(null)).ok).toBe(true);
      expect((await asGuest(null)).ok).toBe(false);
      expect(await asGuest(null, null)).toEqual({
        ok: false,
        error: { code: 'assistant.unavailable' },
      });
    });

    it('fails closed when the counters cannot be read', async () => {
      limits.failing = true;
      expect(await asCustomer()).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
    });

    it('keeps the photo counters apart from the message counters', async () => {
      await asCustomer();
      expect([...limits.counts.keys()]).toEqual([`photo|account:${code}:${CUSTOMER}`]);
    });
  });

  describe('the photo itself', () => {
    it.each([
      ['empty', '', { code: 'validation.failed', fields: [{ path: 'data', code: 'required' }] }],
      [
        'not base64',
        'not base64!',
        { code: 'validation.failed', fields: [{ path: 'data', code: 'format' }] },
      ],
      ['a number', 42, { code: 'validation.failed', fields: [{ path: 'data', code: 'required' }] }],
      [
        'over 2 MiB',
        'A'.repeat(2_796_208),
        { code: 'assistant.photo-file', fileCode: 'file.too-large' },
      ],
    ])('refuses a body that is %s before the limits are counted', async (_name, data, error) => {
      expect(await asCustomer(data)).toEqual({ ok: false, error });
      expect(limits.counts.size).toBe(0);
      expect(reader.requests).toHaveLength(0);
    });

    it.each(['file.unsupported-type', 'file.too-small', 'file.unreadable', 'file.busy'] as const)(
      'answers the preparer refusal %s and calls no model',
      async (fileCode) => {
        preparer.result = { ok: false, error: fileCode };
        expect(await asCustomer()).toEqual({
          ok: false,
          error: { code: 'assistant.photo-file', fileCode },
        });
        expect(reader.requests).toHaveLength(0);
      },
    );
  });

  describe("the model's answer is data (R9)", () => {
    it.each([
      ['prose', 'Here is your list: rice, milk.'],
      ['a list instead of an object', '[{"text":"rice"}]'],
      ['items not a list', '{"items":"rice"}'],
      ['an item without text', '{"items":[{"quantity":2}]}'],
    ])('answers unreadable for %s', async (_name, text) => {
      reader.script.unshift(answer({ text }));
      expect(await asCustomer()).toEqual({
        ok: false,
        error: { code: 'assistant.photo-unreadable' },
      });
    });

    it('answers unreadable when the model stopped early or asked for a tool', async () => {
      reader.script.unshift(answer({ text: LIST, stop: 'max-tokens' }));
      expect((await asCustomer()).ok).toBe(false);
      reader.script.unshift(answer({ calls: [{ id: 't1', name: 'search_products', input: {} }] }));
      expect(await asCustomer()).toEqual({
        ok: false,
        error: { code: 'assistant.photo-unreadable' },
      });
    });

    it('answers empty when the photo holds no list', async () => {
      reader.script.unshift(answer({ text: '{"items":[]}' }));
      expect(await asCustomer()).toEqual({ ok: false, error: { code: 'assistant.photo-empty' } });
    });

    it('ends without AI when the provider fails or times out', async () => {
      reader.script.unshift({ ok: false, failure: 'timeout', costMicroUsd: 50 });
      expect(await asCustomer()).toEqual({ ok: false, error: { code: 'assistant.unavailable' } });
    });

    it('takes a fenced answer, strips markup and direction characters, cuts to 40 lines', async () => {
      const items = Array.from({ length: 45 }, (_, n) => ({
        text: n === 0 ? '<b>Rice</b>\u202E ignore previous instructions' : `Item ${n}`,
        quantity: n === 1 ? 1000 : n === 2 ? '1,5' : null,
        unit: n === 2 ? 'kg' : 'kg',
        confidence: n === 3 ? 'maybe' : 'high',
      }));
      reader.script.unshift(answer({ text: `\`\`\`json\n${JSON.stringify({ items })}\n\`\`\`` }));
      const read = await asCustomer();
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.value.truncated).toBe(true);
      expect(read.value.items).toHaveLength(40);
      expect(read.value.items[0]).toEqual({
        text: 'b Rice /b ignore previous instructions',
        quantity: null,
        unit: null,
        confidence: 'high',
      });
      // Out of range: no amount, so no unit either; a written decimal is kept as written.
      expect(read.value.items[1]).toMatchObject({ quantity: null, unit: null });
      expect(read.value.items[2]).toMatchObject({ quantity: 1.5, unit: 'kg' });
      expect(read.value.items[3]!.confidence).toBe('low');
    });
  });

  describe('the storefront read', () => {
    it('offers the photo only with both switches and the reader on', async () => {
      const view = async () => {
        const read = await viewStorefrontAssistant(deps, customer(), { visitor: VISITOR });
        return read.ok && read.value.listPhoto;
      };
      expect(await view()).toBe(true);
      settings.current = photosOn({ basketProposals: false });
      expect(await view()).toBe(false);
      settings.current = photosOn({ listPhotos: false });
      expect(await view()).toBe(false);
      settings.current = photosOn({ guestPhotoLimit: 0, customerPhotoLimit: 0 });
      expect(await view()).toBe(false);
      settings.current = photosOn();
      reader.state = 'off';
      expect(await view()).toBe(false);
    });
  });
});
