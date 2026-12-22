import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { IssuePreviewToken } from '../src/modules/assistant/application/use-cases/issue-preview-token.use-case';
import { SetAssistantSettings } from '../src/modules/assistant/application/use-cases/set-assistant-settings.use-case';
import { ViewAssistantInsights } from '../src/modules/assistant/application/use-cases/view-assistant-insights.use-case';
import { ViewAssistantSettings } from '../src/modules/assistant/application/use-cases/view-assistant-settings.use-case';
import { ViewAssistantSettingsHistory } from '../src/modules/assistant/application/use-cases/view-assistant-settings-history.use-case';
import { ViewStorefrontAssistant } from '../src/modules/assistant/application/use-cases/view-storefront-assistant.use-case';
import { PREVIEW_TOKENS } from '../src/modules/assistant/application/ports/preview-tokens';
import type { PreviewTokens } from '../src/modules/assistant/application/ports/preview-tokens';
import { QUICK_PROMPTS } from '../src/modules/assistant/application/ports/quick-prompts';
import type { QuickPrompts } from '../src/modules/assistant/application/ports/quick-prompts';
import { CatalogueQuickPrompts } from '../src/modules/assistant/infrastructure/catalogue-quick-prompts';
import { DEFAULT_ASSISTANT_SETTINGS } from '../src/modules/assistant/domain/assistant-settings';
import { ASSISTANT_STATUS } from '../src/modules/assistant/presentation/http-answers';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { completionLineOf, createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The buyer assistant settings routes over HTTP: the real guards and controllers; the use cases
// are stubs, so this proves the session, the admin population, Origin and CSRF, the closed body
// (top level and settings), the status of each refusal, the answer shape and `no-store`, and that
// the storefront read takes no session. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-19T21:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const SELLER_ACCOUNT = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const PATH = '/assistant/admin/settings';
const PUBLIC = '/assistant/storefront';
const VIEW = {
  version: 2,
  settings: DEFAULT_ASSISTANT_SETTINGS,
  apiKey: 'not-set',
  unavailableOptions: { scope: [], supportHandoff: ['in-panel-form'] },
};
const LAST_CHANGED = {
  at: Temporal.Instant.from('2026-10-18T09:30:00Z'),
  byDisplayName: 'Sara K.',
  byKind: 'member',
} as const;
const LAST_CHANGED_BODY = {
  at: '2026-10-18T09:30:00Z',
  byDisplayName: 'Sara K.',
  byKind: 'member',
};
const STOREFRONT = {
  enabled: true,
  guestsAllowed: true,
  replyLanguage: 'buyer',
  welcomeText: 'Hi',
  retentionDays: { customer: 30, guest: 30 },
  quickPrompts: ['What is on special?'],
  preview: false,
};
const PREVIEW_PATH = '/assistant/admin/preview-token';
const PREVIEW_KEY = 'e2e-preview-key_0123456789abcdefghijABCDEF';

it('maps every refusal code of the assistant routes to its exact status', () => {
  expect(ASSISTANT_STATUS).toEqual({
    'validation.failed': 400,
    'assistant.conflict': 409,
    'assistant.off': 403,
    'assistant.sign-in-required': 403,
    'assistant.conversation-not-found': 404,
    'assistant.message-not-found': 404,
    'assistant.conversation-full': 409,
    'request.throttled': 429,
    'assistant.paused': 503,
    'assistant.preview-unavailable': 503,
    'assistant.unavailable': 503,
    // The photo of a list (stage 3, ADR-0062).
    'assistant.photo-off': 403,
    'assistant.photo-unreadable': 422,
    'assistant.photo-empty': 422,
    // The seller assistant (seller assistant phase 0): Login as Seller, a plan without it, the
    // team's month used up.
    'access.acting-as-refused': 403,
    'assistant.not-in-plan': 403,
    'assistant.limit-reached': 429,
    // A seller's change set (seller assistant phase 1): gone, expired or another seller's, and a
    // feature the seller's plan leaves out.
    'assistant.change-set-not-found': 404,
    'assistant.feature-off': 403,
    // A bulk edit the seller confirms (seller assistant phase 2).
    'assistant.bulk-edit-no-offers': 422,
    'assistant.bulk-edit-too-many-offers': 422,
    'assistant.bulk-edit-nothing-to-change': 422,
    'assistant.bulk-edit-offers-changed': 409,
    'assistant.change-set-limit': 409,
    'assistant.change-set-empty': 422,
    'assistant.change-set-too-large': 422,
    'assistant.change-set-invalid': 422,
    // The price list reader (seller assistant phase 1, PR 5): a table that cannot be read, a
    // mapping that does not fit, prices that do not include tax; a pasted text over its limit.
    'price-list.prices-must-include-tax': 422,
    'price-list.empty': 422,
    'price-list.not-a-table': 422,
    'price-list.too-many-rows': 422,
    'price-list.too-many-columns': 422,
    'price-list.text-too-long': 413,
    'price-list.mapping-invalid': 422,
    'price-list.mapping-needs-product-column': 422,
    'price-list.mapping-needs-price-or-stock': 422,
    'price-list.photo-unreadable': 422,
    'price-list.photo-empty': 422,
    // Switching the assistant on without a fresh two-step code (G4d3).
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
  });
});

describe.each(TEST_MARKETS)('assistant settings over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  let actorKinds: string[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ name, input });
      actorKinds.push(context.actor.kind);
      return Promise.resolve(next);
    },
  });

  let logLines: LogLine[] = [];

  async function boot(env?: Record<string, string>) {
    ({ app, logLines } = await createTestApp({
      ...(env === undefined ? {} : { env }),
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ViewAssistantSettings)
          .useValue(stub('view'))
          .overrideProvider(SetAssistantSettings)
          .useValue(stub('set'))
          .overrideProvider(ViewAssistantSettingsHistory)
          .useValue(stub('history'))
          .overrideProvider(ViewStorefrontAssistant)
          .useValue(stub('public'))
          .overrideProvider(ViewAssistantInsights)
          .useValue(stub('insights'))
          .overrideProvider(IssuePreviewToken)
          .useValue(stub('preview')),
    }));
    await app
      .get(SeedRoles)
      .execute(testCallContext(marketOf(), 'system', 'assistant-seed-01'), {});
    for (const [accountId, population, label] of [
      [ADMIN, 'admin', 'admin'],
      [SELLER_ACCOUNT, 'seller', 'seller'],
    ] as const) {
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: label,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
  }

  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? SELLER_ACCOUNT : ADMIN,
        population,
        sellerId: population === 'seller' ? SELLER : null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const call = (
    method: 'get' | 'put',
    population: 'seller' | 'admin',
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actorKinds = [];
    next = ok({ ...VIEW, lastChanged: LAST_CHANGED });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lets an admin read and replace the settings, passing them to the use case', async () => {
    await boot();
    const session = sessionOf('admin', 2);

    const read = await call('get', 'admin', session);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({ ...VIEW, lastChanged: LAST_CHANGED_BODY });

    const settings = { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true };
    const set = await call('put', 'admin', session, { expectedVersion: 2, settings });
    expect(set.status).toBe(200);
    expect(set.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { name: 'view', input: {} },
      { name: 'set', input: { settings, expectedVersion: 2 } },
    ]);
  });

  it('answers a missing two-step code for switching the assistant on as 403 with the action (G4d3)', async () => {
    await boot();
    next = err({ code: 'second-factor.required', actionKey: 'assistant.settings.resume' });
    const settings = { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true };
    const set = await call('put', 'admin', sessionOf('admin', 2), { expectedVersion: 2, settings });
    expect(set.status).toBe(403);
    expect(set.body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'assistant.settings.resume' },
    });
  });

  it('never answers the API key itself', async () => {
    await boot();
    const read = await call('get', 'admin', sessionOf('admin', 2));
    expect(Object.keys(read.body as object).sort()).toEqual([
      'apiKey',
      'lastChanged',
      'settings',
      'unavailableOptions',
      'version',
    ]);
    expect(['set', 'not-set']).toContain((read.body as { apiKey: string }).apiKey);
  });

  it('reads only the admin session: without one, or with a seller cookie, the gate sees an anonymous actor', async () => {
    await boot();
    await call('get', 'admin', {});
    await http()
      .get(PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...sessionOf('seller', 4) });
    await call('get', 'admin', sessionOf('admin', 5));
    // The real gate refuses the anonymous actor (access.unauthenticated); the stub only records it.
    expect(actorKinds).toEqual(['anonymous', 'anonymous', 'authenticated']);
  });

  it('refuses a change from a foreign Origin or a cross-site fetch', async () => {
    await boot();
    const session = sessionOf('admin', 2);
    const settings = { ...DEFAULT_ASSISTANT_SETTINGS };
    const foreign = await http()
      .put(PATH)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        ...session,
        origin: 'https://evil.example',
      })
      .send({ expectedVersion: 0, settings });
    expect(foreign.status).toBe(403);
    const crossSite = await http()
      .put(PATH)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        ...session,
        'sec-fetch-site': 'cross-site',
      })
      .send({ expectedVersion: 0, settings });
    expect(crossSite.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('answers the storefront read with no session, passing only the visitor key and the language', async () => {
    await boot();
    next = ok(STOREFRONT);
    const read = await http()
      .get(PUBLIC)
      .query({ visitor: 'visitor-key-0123456789', lang: 'en-AU' })
      .set({ 'x-market-id': code, cookie: sessionOf('admin', 3).cookie });
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.headers['set-cookie']).toBeUndefined();
    expect(read.body).toEqual(STOREFRONT);
    expect(calls).toEqual([
      {
        name: 'public',
        input: { visitor: 'visitor-key-0123456789', lang: 'en-AU', preview: undefined },
      },
    ]);
    expect(actorKinds).toEqual(['anonymous']);
  });

  it('passes the preview header of the storefront read to the use case, as sent', async () => {
    await boot();
    next = ok({ ...STOREFRONT, preview: true });
    const read = await http()
      .get(PUBLIC)
      .set({ 'x-market-id': code, 'x-assistant-preview': 'ap1.token' });
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ ...STOREFRONT, preview: true });
    expect(calls).toEqual([
      { name: 'public', input: { visitor: undefined, lang: undefined, preview: 'ap1.token' } },
    ]);
  });

  it('issues a preview token to an admin with CSRF, no-store, and maps its refusals', async () => {
    await boot();
    const session = sessionOf('admin', 2);
    const post = (headers: Record<string, string>) =>
      http()
        .post(PREVIEW_PATH)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });

    next = ok({ token: 'ap1.x', expiresAt: '2026-10-19T21:30:00Z' });
    const issued = await post(session);
    expect(issued.status).toBe(200);
    expect(issued.headers['cache-control']).toBe('no-store');
    expect(issued.body).toEqual({ token: 'ap1.x', expiresAt: '2026-10-19T21:30:00Z' });
    expect(calls).toEqual([{ name: 'preview', input: {} }]);
    expect(actorKinds).toEqual(['authenticated']);

    expect((await post({ cookie: session.cookie })).status).toBe(403);
    expect(calls).toHaveLength(1);

    next = err({ code: 'assistant.preview-unavailable' });
    const off = await post(session);
    expect(off.status).toBe(503);
    expect(off.body).toEqual({ statusCode: 503, code: 'assistant.preview-unavailable' });
    next = err({ code: 'access.denied' });
    expect((await post(session)).status).toBe(403);
  });

  it('wires the preview key from the environment: tokens of this Market verify here only', async () => {
    await boot({ ASSISTANT_PREVIEW_TOKEN_KEY: PREVIEW_KEY });
    const tokens = app!.get<PreviewTokens>(PREVIEW_TOKENS, { strict: false });
    expect(tokens.available()).toBe(true);
    const issued = tokens.issue(marketOf(), START)!;
    expect(issued.token).toMatch(/^ap1\./);
    expect(tokens.verify(marketOf(), issued.token, START)).toBe(true);
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', PLATFORM_TENANT_ID);
    expect(tokens.verify(other, issued.token, START)).toBe(false);
    await app!.close();
    app = undefined;
    await boot();
    const unset = app!.get<PreviewTokens>(PREVIEW_TOKENS, { strict: false });
    expect(unset.available()).toBe(false);
    expect(unset.verify(marketOf(), issued.token, START)).toBe(false);
  });

  it('never logs the preview key or a token', async () => {
    await boot({ ASSISTANT_PREVIEW_TOKEN_KEY: PREVIEW_KEY });
    const session = sessionOf('admin', 2);
    const token = 'ap1.1792000000.secret-nonce-0123456789.secret-mac';
    next = ok({ token, expiresAt: '2026-10-19T21:30:00Z' });
    const issued = await http()
      .post(PREVIEW_PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(issued.status).toBe(200);
    next = ok({ ...STOREFRONT, preview: true });
    const read = await http()
      .get(PUBLIC)
      .set({ 'x-market-id': code, 'x-assistant-preview': token });
    expect(read.status).toBe(200);
    completionLineOf(logLines, issued.headers['x-correlation-id']);
    completionLineOf(logLines, read.headers['x-correlation-id']);
    const logs = JSON.stringify(logLines);
    expect(logs).not.toContain(PREVIEW_KEY);
    expect(logs).not.toContain('secret-nonce');
    expect(logs).not.toContain('secret-mac');
  });

  it("wires the checked-in quick prompts in the Market's locales", async () => {
    await boot();
    const prompts = app!.get<QuickPrompts>(QUICK_PROMPTS, { strict: false });
    expect(prompts).toBeInstanceOf(CatalogueQuickPrompts);
    const market = marketOf();
    const plain = prompts.forBuyer(market, null);
    expect(plain.length).toBeGreaterThan(0);
    // AU's default is en; ZZ's is ja, and its en shares the checked-in English prompts.
    if (code === 'ZZ') {
      expect(plain[0]).toBe('今週の特売は？');
      expect(prompts.forBuyer(market, 'ja')).toEqual(plain);
      expect(prompts.forBuyer(market, 'en-US')[0]).toMatch(/special/);
    } else {
      expect(plain[0]).toMatch(/special/);
      expect(prompts.forBuyer(market, 'en-GB')).toEqual(plain);
    }
    expect(prompts.forBuyer(market, '<script>')).toEqual(plain);
  });

  it('refuses the storefront read without a Market header', async () => {
    await boot();
    expect((await http().get(PUBLIC)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a change without CSRF, with a stray field at either level and not as JSON', async () => {
    await boot();
    const session = sessionOf('admin', 2);
    const settings = { ...DEFAULT_ASSISTANT_SETTINGS };

    expect(
      (await call('put', 'admin', { cookie: session.cookie }, { expectedVersion: 0, settings }))
        .status,
    ).toBe(403);
    const extra = await call('put', 'admin', session, { expectedVersion: 0, settings, x: 1 });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'x', code: 'unknown-field' }] },
    });
    const nested = await call('put', 'admin', session, {
      expectedVersion: 0,
      settings: { ...settings, apiKey: 'sk-x' },
    });
    expect(nested.status).toBe(400);
    expect(nested.body).toMatchObject({
      details: { fields: [{ path: 'settings.apiKey', code: 'unknown-field' }] },
    });
    // The model tier went in AI Gateway G4d1: a body that still sends it is refused, not ignored.
    const tier = await call('put', 'admin', session, {
      expectedVersion: 0,
      settings: { ...settings, modelTier: 'fast' },
    });
    expect(tier.status).toBe(400);
    expect(tier.body).toMatchObject({
      details: { fields: [{ path: 'settings.modelTier', code: 'unknown-field' }] },
    });
    // The spend caps went in AI Gateway G4d2 (they are the gateway caps ai-cap-buyer-chat-day and
    // -month): a body that still sends either is refused, not ignored.
    for (const field of ['dailySpendCapUsdCents', 'monthlySpendCapUsdCents']) {
      const capped = await call('put', 'admin', session, {
        expectedVersion: 0,
        settings: { ...settings, [field]: 1_000 },
      });
      expect(capped.status).toBe(400);
      expect(capped.body).toMatchObject({
        details: { fields: [{ path: `settings.${field}`, code: 'unknown-field' }] },
      });
    }
    const notObject = await call('put', 'admin', session, { expectedVersion: 0, settings: [] });
    expect(notObject.status).toBe(400);
    expect(notObject.body).toMatchObject({
      details: { fields: [{ path: 'settings', code: 'type' }] },
    });
    const text = await http()
      .put(PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('lists the history for an admin and passes the paging', async () => {
    await boot();
    next = ok({
      items: [{ id: 'row-1', ...LAST_CHANGED, fields: ['enabled', 'dailySpendCapUsdCents'] }],
      next: 'row-1',
    });
    const session = sessionOf('admin', 2);
    const read = await http()
      .get(`${PATH}/history?limit=5&after=abc`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      items: [{ id: 'row-1', ...LAST_CHANGED_BODY, fields: ['enabled', 'dailySpendCapUsdCents'] }],
      next: 'row-1',
    });
    expect(calls).toEqual([{ name: 'history', input: { after: 'abc', limit: 5 } }]);

    next = err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
    const bad = await http()
      .get(`${PATH}/history?limit=x`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(bad.status).toBe(400);
    expect(calls.at(-1)).toEqual({ name: 'history', input: { after: null, limit: 'invalid' } });

    // The controller only authenticates; the use case decides (application-layer authorisation).
    next = err({ code: 'access.denied' });
    const seller = await http()
      .get(`${PATH}/history`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...sessionOf('seller', 4) });
    expect(seller.status).toBe(403);
  });

  it('maps invalid, conflict and denied', async () => {
    await boot();
    const session = sessionOf('admin', 2);
    const put = () =>
      call('put', 'admin', session, { expectedVersion: 0, settings: DEFAULT_ASSISTANT_SETTINGS });

    next = err({ code: 'validation.failed', fields: [{ path: 'scope', code: 'unavailable' }] });
    const invalid = await put();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({
      details: { fields: [{ path: 'scope', code: 'unavailable' }] },
    });
    next = err({ code: 'assistant.conflict' });
    const conflict = await put();
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ statusCode: 409, code: 'assistant.conflict' });
    // The winning save: who and when.
    next = err({ code: 'assistant.conflict', lastChanged: LAST_CHANGED });
    const named = await put();
    expect(named.status).toBe(409);
    expect(named.body).toEqual({
      statusCode: 409,
      code: 'assistant.conflict',
      details: { lastChanged: LAST_CHANGED_BODY },
    });
    next = err({ code: 'access.denied' });
    expect((await put()).status).toBe(403);
  });

  it('reads the insights for an admin: no-store, query to the use case, days and instants as text', async () => {
    await boot();
    next = ok({
      from: Temporal.PlainDate.from('2026-10-18'),
      to: Temporal.PlainDate.from('2026-10-19'),
      days: [
        { day: Temporal.PlainDate.from('2026-10-18'), conversations: 2, spendMicroUsd: 900 },
        { day: Temporal.PlainDate.from('2026-10-19'), conversations: 0, spendMicroUsd: 0 },
      ],
      totals: { conversations: 2, spendMicroUsd: 900 },
      feedback: {
        up: 1,
        down: 1,
        upShare: 0.5,
        reasons: { wrong: 1, 'not-found': 0, other: 0 },
      },
      handoffs: 1,
      unanswered: {
        total: 1,
        page: 1,
        pageSize: 50,
        truncated: false,
        rows: [
          {
            query: 'saffron?',
            count: 2,
            lastAt: Temporal.Instant.from('2026-10-19T01:00:00Z'),
            reasons: { unavailable: 0, 'tool-failed': 0, 'no-results': 2, 'thumbs-down': 0 },
          },
        ],
      },
    });
    const session = sessionOf('admin', 2);
    const read = await http()
      .get('/assistant/admin/insights?from=2026-10-18&to=2026-10-19&page=1')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toMatchObject({
      from: '2026-10-18',
      to: '2026-10-19',
      days: [
        { day: '2026-10-18', conversations: 2, spendMicroUsd: 900 },
        { day: '2026-10-19', conversations: 0, spendMicroUsd: 0 },
      ],
      handoffs: 1,
      unanswered: { rows: [{ query: 'saffron?', count: 2, lastAt: '2026-10-19T01:00:00Z' }] },
    });
    expect(calls).toEqual([
      { name: 'insights', input: { from: '2026-10-18', to: '2026-10-19', page: '1' } },
    ]);
    expect(actorKinds).toEqual(['authenticated']);

    next = err({ code: 'validation.failed', fields: [{ path: 'from', code: 'range' }] });
    const bad = await http()
      .get('/assistant/admin/insights?from=x')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ details: { fields: [{ path: 'from', code: 'range' }] } });

    // Without a session the gate sees an anonymous actor; the use case refuses it.
    next = err({ code: 'access.unauthenticated' });
    const anonymous = await http()
      .get('/assistant/admin/insights')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
    expect(anonymous.status).toBe(401);
    expect(actorKinds.at(-1)).toBe('anonymous');
  });
});
