import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  BOUNDS,
  DEFAULT_ASSISTANT_SETTINGS,
  inRollout,
  parseAssistantSettings,
  parseWelcomeText,
  rolloutBucket,
  SETTING_FIELDS,
  type AssistantSettings,
} from '../domain/assistant-settings';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../test/support/change-trail-fakes';
import { AssistantPreviewTokenIssued, AssistantSettingsChanged } from '../domain/audit';
import type { AssistantDependencies } from './assistant-dependencies';
import {
  FakeRuntime,
  FakeTools,
  MemoryConversations,
  MemoryLimits,
  MemorySpend,
  FakePreviewTokens,
  RecordingOutbox,
  FixedBlockedWords,
  FixedQuickPrompts,
  SequenceGuestTokens,
  UtcCalendar,
  FakeInsights,
  MemoryFeedback,
  noSellerAssistant,
} from './testing/assistant-fakes';
import type {
  AssistantSettingsRecord,
  AssistantSettingsRepository,
} from './ports/assistant-settings.repository';
import { SetAssistantSettings } from './use-cases/set-assistant-settings.use-case';
import { ViewAssistantSettingsHistory } from './use-cases/view-assistant-settings-history.use-case';
import { ViewAssistantSettings } from './use-cases/view-assistant-settings.use-case';
import { IssuePreviewToken } from './use-cases/issue-preview-token.use-case';
import { ViewStorefrontAssistant } from './use-cases/view-storefront-assistant.use-case';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';

// The buyer assistant settings in memory on both Market fixtures: defaults (off), validation of
// every bound, an admin change with a version and an audit row, the conflict, and the safe subset
// the storefront reads. The API key is reported as set or not, never returned.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-19T21:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const VISITOR = 'visitor-key-0123456789';

class RecordingAudit extends InMemoryAuditTrail implements AuditWriter {
  override record(context: CallContext, entry: AuditEntry): Promise<void> {
    if (
      entry.action !== AssistantSettingsChanged.action &&
      entry.action !== AssistantPreviewTokenIssued.action
    ) {
      throw new Error('audit: unknown action');
    }
    return super.record(context, entry);
  }
}

class MemorySettings implements AssistantSettingsRepository {
  readonly rows: (AssistantSettingsRecord & { changedBy: string })[] = [];
  taken = false;
  latest() {
    return Promise.resolve(this.rows.at(-1) ?? null);
  }
  append(_m: MarketContext, record: AssistantSettingsRecord & { changedBy: Id<'Account'> }) {
    if (this.taken) return Promise.resolve(false);
    this.rows.push(record);
    return Promise.resolve(true);
  }
}

const on = (overrides: Partial<AssistantSettings> = {}): AssistantSettings => ({
  ...DEFAULT_ASSISTANT_SETTINGS,
  enabled: true,
  audience: 'all',
  ...overrides,
});

describe('parseAssistantSettings', () => {
  it('accepts the defaults', () => {
    expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS })).toEqual(
      ok(DEFAULT_ASSISTANT_SETTINGS),
    );
  });

  it('ships the recommended options with the assistant off', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS).toEqual({
      enabled: false,
      audience: 'internal',
      audiencePercent: null,
      scope: 'read-only',
      users: 'guests-and-customers',
      guestMessageLimit: 20,
      customerMessageLimit: 40,
      retention: '30-days',
      replyLanguage: 'buyer',
      supportHandoff: 'email-link',
      basketProposals: false,
      dietBasket: false,
      economicBasket: false,
      listPhotos: false,
      guestPhotoLimit: 2,
      customerPhotoLimit: 5,
      deliveryAreaCheck: false,
      reviewSummaries: false,
      offersList: false,
      orderStatus: false,
      welcomeText: null,
    });
  });

  it('keeps "Diet and allergy basket" off by default and checks it is a boolean', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS.dietBasket).toBe(false);
    expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, dietBasket: true })).toEqual(
      ok({ ...DEFAULT_ASSISTANT_SETTINGS, dietBasket: true }),
    );
    // A panel that does not send it yet saves with the switch off.
    const older: Record<string, unknown> = { ...DEFAULT_ASSISTANT_SETTINGS };
    delete older.dietBasket;
    expect(parseAssistantSettings(older)).toEqual(ok(DEFAULT_ASSISTANT_SETTINGS));
    for (const bad of ['true', 1, null]) {
      expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, dietBasket: bad })).toEqual({
        ok: false,
        error: [{ path: 'dietBasket', code: 'type' }],
      });
    }
  });
  it.each(['deliveryAreaCheck', 'reviewSummaries', 'offersList', 'orderStatus'] as const)(
    'keeps the buyer service %s off by default and checks it is a boolean',
    (field) => {
      expect(DEFAULT_ASSISTANT_SETTINGS[field]).toBe(false);
      expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, [field]: true })).toEqual(
        ok({ ...DEFAULT_ASSISTANT_SETTINGS, [field]: true }),
      );
      // A panel that does not send it yet saves with the switch off.
      const older: Record<string, unknown> = { ...DEFAULT_ASSISTANT_SETTINGS };
      delete older[field];
      expect(parseAssistantSettings(older)).toEqual(ok(DEFAULT_ASSISTANT_SETTINGS));
      for (const bad of ['true', 1, null]) {
        expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, [field]: bad })).toEqual({
          ok: false,
          error: [{ path: field, code: 'type' }],
        });
      }
    },
  );

  it('keeps "Economic basket" off by default and checks it is a boolean', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS.economicBasket).toBe(false);
    expect(parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, economicBasket: true })).toEqual(
      ok({ ...DEFAULT_ASSISTANT_SETTINGS, economicBasket: true }),
    );
    // A panel that does not send it yet saves with the switch off.
    const older: Record<string, unknown> = { ...DEFAULT_ASSISTANT_SETTINGS };
    delete older.economicBasket;
    expect(parseAssistantSettings(older)).toEqual(ok(DEFAULT_ASSISTANT_SETTINGS));
    for (const bad of ['true', 1, null]) {
      expect(
        parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, economicBasket: bad }),
      ).toEqual({ ok: false, error: [{ path: 'economicBasket', code: 'type' }] });
    }
  });

  it('keeps "Basket proposals from a list" off by default and checks it is a boolean', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS.basketProposals).toBe(false);
    expect(
      parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, basketProposals: true }),
    ).toEqual(ok({ ...DEFAULT_ASSISTANT_SETTINGS, basketProposals: true }));
    for (const bad of ['true', 1, null, undefined]) {
      expect(
        parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, basketProposals: bad }),
      ).toEqual({ ok: false, error: [{ path: 'basketProposals', code: 'type' }] });
    }
  });

  it.each([
    ['guestMessageLimit', 4, 'range'],
    ['guestMessageLimit', 61, 'range'],
    ['guestMessageLimit', 20.5, 'type'],
    ['customerMessageLimit', 4, 'range'],
    ['customerMessageLimit', 121, 'range'],
    ['customerMessageLimit', '40', 'type'],
    ['enabled', 'true', 'type'],
    ['audience', 'everyone', 'type'],
    ['audiencePercent', 10, 'type'],
    ['users', 'guests', 'type'],
    ['retention', '7-days', 'type'],
    ['replyLanguage', 'fa', 'type'],
    ['supportHandoff', 'in-panel-form', 'unavailable'],
    ['welcomeText', 42, 'type'],
    ['welcomeText', undefined, 'type'],
  ] as const)('refuses %s = %j (%s)', (path, value, code) => {
    const result = parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS, [path]: value });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContainEqual({ path, code });
  });

  it('accepts the cart-suggestions scope (S1-B1) and keeps read-only as the default', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS.scope).toBe('read-only');
    const result = parseAssistantSettings({
      ...DEFAULT_ASSISTANT_SETTINGS,
      scope: 'cart-suggestions',
    });
    expect(result.ok && result.value.scope).toBe('cart-suggestions');
  });

  it('needs a percentage of 1 to 100 for a percentage rollout, and only then', () => {
    const percent = (audiencePercent: unknown) =>
      parseAssistantSettings({
        ...DEFAULT_ASSISTANT_SETTINGS,
        audience: 'percent',
        audiencePercent,
      });
    expect(percent(10).ok).toBe(true);
    expect(percent(100).ok).toBe(true);
    for (const bad of [0, 101]) {
      expect(percent(bad)).toEqual({
        ok: false,
        error: [{ path: 'audiencePercent', code: 'range' }],
      });
    }
    expect(percent(null)).toEqual({
      ok: false,
      error: [{ path: 'audiencePercent', code: 'type' }],
    });
  });

  it('holds no spend caps since AI Gateway G4d2: they are the gateway caps of the buyer chat', () => {
    expect(SETTING_FIELDS).not.toContain('dailySpendCapUsdCents');
    expect(SETTING_FIELDS).not.toContain('monthlySpendCapUsdCents');
    const result = parseAssistantSettings({ ...DEFAULT_ASSISTANT_SETTINGS });
    expect(result.ok && Object.keys(result.value)).not.toContain('dailySpendCapUsdCents');
    expect(Object.keys(BOUNDS)).not.toContain('dailySpendCapUsdCents');
  });

  it('refuses a non-object', () => {
    for (const value of [null, [], 'x', 1]) {
      expect(parseAssistantSettings(value)).toEqual({
        ok: false,
        error: [{ path: '', code: 'type' }],
      });
    }
  });
});

describe('parseWelcomeText', () => {
  it('trims, keeps Persian with its zero-width non-joiner, and maps empty to the default', () => {
    expect(parseWelcomeText('  سلام! می‌توانم کمک کنم؟ ')).toEqual(ok('سلام! می‌توانم کمک کنم؟'));
    expect(parseWelcomeText('   ')).toEqual(ok(null));
    expect(parseWelcomeText(null)).toEqual(ok(null));
    expect(parseWelcomeText('x'.repeat(200))).toEqual(ok('x'.repeat(200)));
  });

  it.each([
    ['x'.repeat(201), 'range'],
    ['Hi\u0000there', 'format'],
    ['Hi\nthere', 'format'],
    ['Hi ‮ereht', 'format'],
    ['<b>Hi</b>', 'format'],
  ] as const)('refuses %j', (value, code) => {
    expect(parseWelcomeText(value)).toEqual({ ok: false, error: { path: 'welcomeText', code } });
  });
});

describe('the rollout', () => {
  it('spreads visitors into stable buckets', () => {
    expect(rolloutBucket('AU', VISITOR)).toBe(rolloutBucket('AU', VISITOR));
    const buckets = new Set(
      Array.from({ length: 500 }, (_, n) => rolloutBucket('AU', `visitor-${n}`)),
    );
    expect(buckets.size).toBeGreaterThan(90);
    for (const bucket of buckets) expect(bucket).toBeGreaterThanOrEqual(0);
    for (const bucket of buckets) expect(bucket).toBeLessThan(100);
  });

  it('shows nothing when off or internal, everything when all, a share when percent', () => {
    expect(inRollout(DEFAULT_ASSISTANT_SETTINGS, 'AU', VISITOR)).toBe(false);
    expect(inRollout(on({ enabled: false }), 'AU', VISITOR)).toBe(false);
    expect(inRollout(on({ audience: 'internal' }), 'AU', VISITOR)).toBe(false);
    // A valid preview token puts a browser in whatever the audience, never past the switch.
    expect(inRollout(on({ audience: 'internal' }), 'AU', null, true)).toBe(true);
    expect(inRollout(on({ audience: 'percent', audiencePercent: 1 }), 'AU', null, true)).toBe(true);
    expect(inRollout(on({ enabled: false, audience: 'internal' }), 'AU', VISITOR, true)).toBe(
      false,
    );
    expect(inRollout(on(), 'AU', null)).toBe(true);
    expect(inRollout(on({ audience: 'percent', audiencePercent: 100 }), 'AU', VISITOR)).toBe(true);
    expect(inRollout(on({ audience: 'percent', audiencePercent: 100 }), 'AU', null)).toBe(false);
    const half = on({ audience: 'percent', audiencePercent: 50 });
    const shown = Array.from({ length: 1000 }, (_, n) => inRollout(half, 'AU', `v-${n}`)).filter(
      Boolean,
    ).length;
    expect(shown).toBeGreaterThan(400);
    expect(shown).toBeLessThan(600);
  });
});

describe.each(TEST_MARKET_IDS)('assistant settings use cases in market %s', (code) => {
  let deps: AssistantDependencies;
  let settings: MemorySettings;
  let audit: RecordingAudit;
  let actors: FakeChangeActors;
  let clock: FixedClock;
  let runtime: FakeRuntime;
  let stepUp: FakeStepUp;
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `assistant-${population}-abcd`,
    );
  const admin = () => actor('admin');
  const seller = () => actor('seller');
  const anonymous = () => testCallContext(market, 'anonymous');

  beforeEach(() => {
    settings = new MemorySettings();
    clock = new FixedClock(T0);
    audit = new RecordingAudit(clock);
    actors = new FakeChangeActors();
    stepUp = new FakeStepUp();
    const unitOfWork = new FakeUnitOfWork();
    runtime = new FakeRuntime();
    runtime.unitOfWork = unitOfWork;
    const conversations = new MemoryConversations();
    deps = {
      unitOfWork,
      settings,
      runtime,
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
      trail: changeTrailOf(unitOfWork, audit, actors),
      stepUp,
      ...noSellerAssistant(),
    };
  });

  const view = () => new ViewAssistantSettings(gate, deps).execute(admin(), {});
  const set = (next: unknown, expectedVersion: unknown = 0, context = admin()) =>
    new SetAssistantSettings(gate, deps).execute(context, { settings: next, expectedVersion });
  const storefront = (visitor: unknown = VISITOR, lang?: unknown, preview?: unknown) =>
    new ViewStorefrontAssistant(gate, deps).execute(anonymous(), { visitor, lang, preview });
  const issue = (context = admin()) => new IssuePreviewToken(gate, deps).execute(context, {});

  it('reads the defaults as version 0, with the key status and no model tier (G4d1)', async () => {
    const read = await view();
    expect(read).toEqual(
      ok({
        version: 0,
        settings: DEFAULT_ASSISTANT_SETTINGS,
        apiKey: 'set',
        unavailableOptions: { scope: [], supportHandoff: ['in-panel-form'] },
        spend: { todayMicroUsd: 0, monthMicroUsd: 0, conversationsToday: 0, lastAutoOff: null },
        lastChanged: null,
      }),
    );
    runtime.key = false;
    const unset = await view();
    expect(unset.ok && unset.value.apiKey).toBe('not-set');
  });

  it('saves a change as the next version with an audit row of the versions and the switch', async () => {
    const saved = await set(on({ welcomeText: 'Hello' }));
    expect(saved.ok && saved.value.version).toBe(1);
    expect(settings.rows).toEqual([
      { version: 1, settings: on({ welcomeText: 'Hello' }), changedAt: T0, changedBy: ADMIN },
    ]);
    expect(audit.entries).toEqual([
      AssistantSettingsChanged.entry('assistant-settings', {
        before: {
          version: 0,
          enabled: false,
          users: 'guests-and-customers' as const,
          retentionDays: 30,
          dailySpendCapUsdCents: null,
          monthlySpendCapUsdCents: null,
        },
        after: {
          version: 1,
          enabled: true,
          users: 'guests-and-customers' as const,
          retentionDays: 30,
          dailySpendCapUsdCents: null,
          monthlySpendCapUsdCents: null,
        },
      }),
    ]);

    const again = await set(on({ welcomeText: 'Hello' }), 1);
    expect(again.ok && again.value.version).toBe(1);
    expect(settings.rows).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);

    const off = await set(on({ enabled: false, welcomeText: 'Hello' }), 1);
    expect(off.ok && off.value.version).toBe(2);
    expect(audit.entries[1]).toEqual(
      AssistantSettingsChanged.entry('assistant-settings', {
        before: {
          version: 1,
          enabled: true,
          users: 'guests-and-customers' as const,
          retentionDays: 30,
          dailySpendCapUsdCents: null,
          monthlySpendCapUsdCents: null,
        },
        after: {
          version: 2,
          enabled: false,
          users: 'guests-and-customers' as const,
          retentionDays: 30,
          dailySpendCapUsdCents: null,
          monthlySpendCapUsdCents: null,
        },
      }),
    );
  });

  it('spends a fresh two-step code to switch the assistant on, never to switch it off or tune it (G4d3)', async () => {
    stepUp.proofs = 0;
    expect(await set(on())).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'assistant.settings.resume' },
    });
    expect(settings.rows).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
    stepUp.proofs = 1;
    expect((await set(on())).ok).toBe(true);
    expect(stepUp.spent).toEqual(['assistant.settings.resume']);
    // A stale version spends no proof; tuning while on and switching off need none.
    stepUp.proofs = 1;
    expect(!(await set(on({ welcomeText: 'Hi' }), 0)).ok).toBe(true);
    stepUp.proofs = 0;
    expect((await set(on({ welcomeText: 'Hi' }), 1)).ok).toBe(true);
    expect((await set(on({ enabled: false, welcomeText: 'Hi' }), 2)).ok).toBe(true);
    expect(stepUp.spent).toEqual(['assistant.settings.resume']);
    // Switching it on again asks again.
    expect(await set(on({ welcomeText: 'Hi' }), 3)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'assistant.settings.resume' },
    });
    expect(settings.rows).toHaveLength(3);
  });

  it('answers a conflict for a stale version or a lost race, and writes nothing', async () => {
    await set(on());
    const winner = { at: T0, byDisplayName: null, byKind: 'member' };
    expect(await set(on({ guestMessageLimit: 30 }), 0)).toEqual({
      ok: false,
      error: { code: 'assistant.conflict', lastChanged: winner },
    });
    settings.taken = true;
    expect(await set(on({ guestMessageLimit: 30 }), 1)).toEqual({
      ok: false,
      error: { code: 'assistant.conflict', lastChanged: winner },
    });
    expect(settings.rows).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);
  });

  it('says who saved last and when, on the read, the save and the conflict', async () => {
    actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
    const saved = await set(on());
    const lastChanged = { at: T0, byDisplayName: 'Sara K.', byKind: 'member' };
    expect(saved.ok && saved.value.lastChanged).toEqual(lastChanged);
    const read = await view();
    expect(read.ok && read.value.lastChanged).toEqual(lastChanged);
    expect(await set(on({ guestMessageLimit: 30 }), 0)).toEqual({
      ok: false,
      error: { code: 'assistant.conflict', lastChanged },
    });
    actors.failure = new Error('identity is down');
    const degraded = await view();
    expect(degraded.ok && degraded.value.lastChanged).toBeNull();
  });

  it('lists the history with the changed settings before and after, never the welcome text', async () => {
    actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
    await set(on({ welcomeText: 'Secret greeting' }));
    clock.advance(Temporal.Duration.from({ minutes: 3 }));
    await set(on({ welcomeText: 'Secret greeting', users: 'customers-only' }), 1);
    const history = (input: object, context = admin()) =>
      new ViewAssistantSettingsHistory(gate, deps).execute(context, input);
    const page = await history({});
    expect(page.ok && page.value.items.map((i) => [i.at, i.byDisplayName, i.fields])).toEqual([
      [T0.add({ minutes: 3 }), 'Sara K.', ['users']],
      [T0, 'Sara K.', ['enabled']],
    ]);
    expect(page.ok && page.value.items.map((i) => i.changes)).toEqual([
      [{ field: 'users', before: 'guests-and-customers', after: 'customers-only' }],
      [{ field: 'enabled', before: false, after: true }],
    ]);
    expect(JSON.stringify(page)).not.toContain('Secret greeting');
    expect((await history({ limit: 0 })).ok).toBe(false);
    for (const context of [seller(), anonymous()])
      expect((await history({}, context)).ok).toBe(false);
  });

  it('refuses invalid settings and a bad expected version together, writing nothing', async () => {
    const result = await set({ ...DEFAULT_ASSISTANT_SETTINGS, guestMessageLimit: 1000 }, -1);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'expectedVersion', code: 'range' },
          { path: 'guestMessageLimit', code: 'range' },
        ],
      },
    });
    expect(settings.rows).toEqual([]);
  });

  it('lets no one but an admin read or change the settings', async () => {
    expect(await new ViewAssistantSettings(gate, deps).execute(seller(), {})).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await set(on(), 0, seller())).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(settings.rows).toEqual([]);
  });

  describe('the storefront read', () => {
    const OFF = {
      enabled: false,
      guestsAllowed: false,
      replyLanguage: 'buyer',
      welcomeText: null,
      retentionDays: null,
      quickPrompts: [],
      preview: false,
      listPhoto: false,
    };
    // The fake answers each fixture's default: English for AU, Japanese for ZZ.
    const EN = code === 'ZZ' ? FixedQuickPrompts.JA : FixedQuickPrompts.EN;

    it('is off by default', async () => {
      expect(await storefront()).toEqual(ok(OFF));
    });

    it('answers the safe subset when on for everyone', async () => {
      await set(on({ users: 'customers-only', replyLanguage: 'english', welcomeText: 'Hi' }));
      expect(await storefront()).toEqual(
        ok({
          enabled: true,
          guestsAllowed: false,
          replyLanguage: 'english',
          welcomeText: 'Hi',
          retentionDays: { customer: 30, guest: 30 },
          quickPrompts: EN,
          preview: false,
          listPhoto: false,
        }),
      );
      await set(on({ welcomeText: 'Hi' }), 1);
      expect(await storefront(undefined)).toEqual(
        ok({
          enabled: true,
          guestsAllowed: true,
          replyLanguage: 'buyer',
          welcomeText: 'Hi',
          retentionDays: { customer: 30, guest: 30 },
          quickPrompts: EN,
          preview: false,
          listPhoto: false,
        }),
      );
    });

    it.each([
      ['none', { customer: 0, guest: 0 }],
      ['30-days', { customer: 30, guest: 30 }],
      ['12-months', { customer: 365, guest: 30 }],
    ] as const)(
      'says how long a conversation is kept with retention %s',
      async (retention, days) => {
        await set(on({ retention }));
        const read = await storefront();
        expect(read.ok && read.value.retentionDays).toEqual(days);
      },
    );

    it("passes the storefront's language to the quick prompts, as sent", async () => {
      await set(on());
      const prompts = deps.quickPrompts as FixedQuickPrompts;
      const read = await storefront(VISITOR, 'ja-JP');
      expect(read.ok && read.value.quickPrompts).toEqual(['今週の特売は？']);
      await storefront(VISITOR, 42);
      expect(prompts.asked).toEqual(['ja-JP', null]);
    });

    it('stays off without the API key, or while the Market has no list for the chat task type (no route, G4d1)', async () => {
      await set(on({ welcomeText: 'Hi' }));
      runtime.key = false;
      expect(await storefront()).toEqual(ok(OFF));
      runtime.key = true;
      runtime.routed = false;
      expect(await storefront()).toEqual(ok(OFF));
      runtime.routed = true;
      const read = await storefront();
      expect(read.ok && read.value.enabled).toBe(true);
    });

    it('stays off while an AI budget cap is full (AI Gateway G2)', async () => {
      await set(on({ welcomeText: 'Hi' }));
      runtime.overBudget = true;
      expect(await storefront()).toEqual(ok(OFF));
      runtime.overBudget = false;
      const read = await storefront();
      expect(read.ok && read.value.enabled).toBe(true);
    });

    it('stays off for the internal audience and leaves a visitor without a usable key out of a percentage', async () => {
      await set(on({ audience: 'internal' }));
      expect(await storefront()).toEqual(ok(OFF));
      await set(on({ audience: 'percent', audiencePercent: 100 }), 1);
      const shown = await storefront();
      expect(shown.ok && shown.value.enabled).toBe(true);
      for (const bad of [null, 'short', 'x'.repeat(65), 'bad key with spaces!', ['a']]) {
        expect(await storefront(bad)).toEqual(ok(OFF));
      }
    });
  });

  describe('the internal preview', () => {
    const EN = code === 'ZZ' ? FixedQuickPrompts.JA : FixedQuickPrompts.EN;
    const OFF = {
      enabled: false,
      guestsAllowed: false,
      replyLanguage: 'buyer',
      welcomeText: null,
      retentionDays: null,
      quickPrompts: [],
      preview: false,
      listPhoto: false,
    };
    const tokenOf = async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error(issued.error.code);
      return issued.value.token;
    };

    it('issues a 30-minute token to an admin, with an audit row of its expiry only', async () => {
      const issued = await issue();
      expect(issued).toEqual(
        ok({ token: expect.any(String) as unknown, expiresAt: '2026-10-19T21:30:00Z' }),
      );
      expect(audit.entries).toEqual([
        AssistantPreviewTokenIssued.entry('assistant-settings', {
          after: { expiresAt: T0.add({ minutes: 30 }) },
        }),
      ]);
      expect(JSON.stringify(audit.entries)).not.toContain(issued.ok ? issued.value.token : '-');
    });

    it('refuses a seller or a visitor, and answers unavailable without a key', async () => {
      expect(await issue(seller())).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect((await issue(anonymous())).ok).toBe(false);
      (deps.previewTokens as FakePreviewTokens).available_ = false;
      expect(await issue()).toEqual({
        ok: false,
        error: { code: 'assistant.preview-unavailable' },
      });
      expect(audit.entries).toEqual([]);
    });

    it('refuses an admin without assistant.settings.manage, asking for that key only', async () => {
      const asked: unknown[] = [];
      const denying = createUseCaseGate(markets, {
        check: (_context, declaration) => {
          asked.push(declaration.rule);
          return Promise.resolve({ allowed: false, denial: { code: 'access.denied' } });
        },
      });
      expect(await new IssuePreviewToken(denying, deps).execute(admin(), {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(asked).toEqual([{ kind: 'permissions', allOf: ['assistant.settings.manage'] }]);
      expect(audit.entries).toEqual([]);
    });

    it('shows the assistant to a browser with a valid token while the audience is internal', async () => {
      await set(on({ audience: 'internal', welcomeText: 'Hi' }));
      const token = await tokenOf();
      expect(await storefront(VISITOR, undefined, token)).toEqual(
        ok({
          enabled: true,
          guestsAllowed: true,
          replyLanguage: 'buyer',
          welcomeText: 'Hi',
          retentionDays: { customer: 30, guest: 30 },
          quickPrompts: EN,
          preview: true,
          listPhoto: false,
        }),
      );
      // No visitor key is needed, and a percentage rollout lets the token in too.
      expect((await storefront(undefined, undefined, token)).ok).toBe(true);
      await set(on({ audience: 'percent', audiencePercent: 1 }), 1);
      const read = await storefront('x', undefined, token);
      expect(read.ok && read.value.enabled && read.value.preview).toBe(true);
    });

    it('never passes the kill switch, a missing model, an expired token or another Market', async () => {
      await set(on({ audience: 'internal' }));
      const token = await tokenOf();
      for (const bad of ['', 'preview:XX:9999999999999', ['x'], 42, token + 'x']) {
        expect(await storefront(VISITOR, undefined, bad)).toEqual(ok(OFF));
      }
      clock.advance(Temporal.Duration.from({ minutes: 30 }));
      expect(await storefront(VISITOR, undefined, token)).toEqual(ok(OFF));
      const fresh = await tokenOf();
      runtime.key = false;
      expect(await storefront(VISITOR, undefined, fresh)).toEqual(ok(OFF));
      runtime.key = true;
      await set(on({ enabled: false, audience: 'internal' }), 1);
      expect(await storefront(VISITOR, undefined, fresh)).toEqual(ok(OFF));
    });
  });
});
