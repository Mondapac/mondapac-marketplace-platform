import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { EraseExpiredConnections } from '../src/modules/settings/application/use-cases/erase-expired-connections.use-case';
import { SETTINGS_CONNECTIONS_STEP_UP } from '../src/modules/settings/contracts/step-up';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { ModelGateway } from '../src/platform/ai/model-gateway';
import { CLOCK } from '../src/platform/clock/clock.module';
import {
  CONNECTION_FETCH,
  type ConnectionFetch,
} from '../src/platform/connections/connection-check';
import { ConnectionCatalogue } from '../src/platform/connections/connection-service';
import { CONNECTION_STORE } from '../src/platform/connections/connection-store';
import { CONNECTIONS, type Connections } from '../src/platform/connections/connections';
import { CONNECTION_SERVICES } from '../src/platform/connections/services';
import { ABN_LOOKUP_CONNECTION } from '../src/platform/connections/services/abn-lookup';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { SettingsModule } from '../src/modules/settings/settings.module';
import { HostedMarketContexts } from '../src/platform/languages/hosted-market-contexts';
import { MONDAPAC_DRIVE_CONNECTION } from '../src/platform/connections/services/mondapac-drive';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK, type UnitOfWork } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MemoryConnectionStore } from './support/memory-connection-store';
import { current, SharedTestApps } from './support/shared-test-app';
import type { LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Settings > Connections over HTTP with the real guards, use cases, sealing and live snapshot; the
// tables are in memory (ADR-0080). Known keys are entered well, badly and in the wrong places, and then
// looked for in every answer, log line, audit entry, event and stored row.

const START = Temporal.Instant.from('2026-12-27T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [ADMIN, VIEWER] = [id<'Account'>(0xa001), id<'Account'>(0xa002)];
const PAGE = '/settings/admin/connections';
const [FIRST, SECOND] = [
  'cafe0001-5ec2-4e7a-9b1c-0123456789ab',
  'cafe0002-5ec2-4e7a-9b1c-0123456789cd',
];
/** A key pasted into the wrong field, or in a form the service does not take. */
const WRONG = 'canary-7f3e-not-a-guid';
const SITE_ID = '123456789012-madeup.apps.googleusercontent.com';
const SITE_SECRET = 'canary-secret-made-up-for-tests';

/** Stands in for a key of an AI route; the provider is a stand-in too. */
const AI_KEY = 'canary-ai-key-0123456789-e2e-41c7';

const keyFile = path.join(mkdtempSync(path.join(tmpdir(), 'connections-')), 'key.txt');
const wrappingKey = randomBytes(32).toString('base64url');
writeFileSync(keyFile, wrappingKey, { mode: 0o600 });

describe.each(TEST_MARKETS)('connections over HTTP in market %s', (code) => {
  const marketId = code as AccountState['marketId'];
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const apps = new SharedTestApps();
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let clock: FixedClock;
  let store: MemoryConnectionStore;
  let answers: unknown[];
  /** The outside service: the GUIDs it was asked about, and what it says. */
  let asked: (string | null)[];
  let register: 'working' | 'refused' | 'down';
  const outside: ConnectionFetch = (url, { headers }) => {
    if (url.startsWith('https://api.mapbox.com/tokens/v2?')) {
      return Promise.resolve(new Response('{"code":"TokenValid"}'));
    }
    if (new URL(url).host === 'api.anthropic.com') {
      asked.push(headers['x-api-key'] ?? null);
      return Promise.resolve(new Response(JSON.stringify({ data: [] })));
    }
    asked.push(new URL(url).searchParams.get('guid'));
    // An error of the client can quote the address, and the address holds the key.
    if (register === 'down') return Promise.reject(new Error(`no route to ${url}`));
    const answer =
      register === 'working'
        ? { Abn: '51824753556', Message: '' }
        : { Abn: '', Message: 'The GUID entered is not recognised as a Registered Party' };
    return Promise.resolve(new Response(`callback(${JSON.stringify(answer)})`));
  };

  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);

  /** The fakes' unit, but a refusal leaves no connection row behind, as in the database. */
  const rollingBack: UnitOfWork = {
    ...fakes.unitOfWork,
    run: async (...args) => {
      const back = store.savepoint();
      const result = await fakes.unitOfWork.run(...args);
      if (!result.ok) back();
      return result;
    },
  };

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    store = new MemoryConnectionStore();
    answers = [];
    asked = [];
    register = 'working';
    ({ app, logLines } = await apps.get('connections', {
      panelOrigins: true,
      env: {
        NODE_ENV: 'test',
        // One Market: a service for the whole site cannot be saved where two share it.
        HOSTED_MARKETS: code,
        CONNECTION_KEY_WRAPPER: 'file',
        CONNECTION_KEY_FILE: keyFile,
        AI_TEST_ROUTES: 'anthropic-api',
      },
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(UNIT_OF_WORK)
          .useValue(rollingBack)
          // ABN Lookup belongs to AU; here it stands for any service, in both Markets. A courier's
          // keys are high risk, which this server's key file may not hold.
          .overrideProvider(ConnectionCatalogue)
          .useValue(
            new ConnectionCatalogue(
              CONNECTION_SERVICES.map((service) =>
                service === ABN_LOOKUP_CONNECTION || service === MONDAPAC_DRIVE_CONNECTION
                  ? { ...service, usedIn: () => true }
                  : service,
              ),
            ),
          )
          .overrideProvider(CONNECTION_FETCH)
          .useValue(outside)
          .overrideProvider(CONNECTION_STORE)
          .useValue(current(() => store)),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'connect-seed-01'), {});
    for (const [n, accountId, seedCode] of [
      [1, ADMIN, 'platform-administrator'],
      [2, VIEWER, 'viewer'],
    ] as const) {
      fakes.seedAccount({
        ...{ id: accountId, marketId, population: 'admin', displayName: seedCode },
        email: { typed: `${seedCode}@example.com`, normalized: `${seedCode}@example.com` },
        ...{ status: 'active', emailVerifiedAt: START, existingAccountNoticeAt: null },
        ...{ signedUpAt: START, createdAt: START, version: 1 },
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        ...{ id: id<'RoleAssignment'>(0xe000 + n), marketId, accountId, version: 1 },
        roleId: [...fakes.roles.values()].find(
          (role) =>
            role.marketId === code && role.scope === 'platform' && role.seedCode === seedCode,
        )!.id,
        ...{ assignedByAccountId: null, assignedAt: START },
      });
      fakes.factors.set(accountId, {
        ...{ id: id<'SecondFactor'>(0xf300 + n), marketId, accountId, state: 'active' },
        ...{ secretCiphertext: 'sealed', pendingSecretCiphertext: null, lastAcceptedStep: null },
        ...{ activatedAt: START, lockedAt: null, createdAt: START, version: 1 },
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
      });
    }
  });
  afterAll(() => apps.close());

  function sessionOf(accountId: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        ...{ id: id<'Session'>(0xf100 + n), marketId, accountId, population: 'admin' },
        ...{ sellerId: null, transport: 'cookie', now: clock.now() },
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
      }),
      issued.tokenHash,
    );
    return {
      session: id<'Session'>(0xf100 + n),
      headers: {
        cookie: `__Host-session-admin-${code}=${issued.token}`,
        'x-csrf-token': csrfTokenFor(issued.token),
      } as Record<string, string>,
    };
  }
  const call = async (
    method: 'get' | 'post',
    at: string,
    headers: Record<string, string>,
    body: object = {},
  ) => {
    const sent = request(app.getHttpServer())
      [method](`${PAGE}${at}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    const answer = await (method === 'get' ? sent : sent.send(body));
    answers.push([answer.status, answer.headers, answer.text]);
    return answer;
  };
  const prove = (session: string, subject: string) => {
    const key = `${code}|${session}|${SETTINGS_CONNECTIONS_STEP_UP}`;
    fakes.stepUpProofs.set(key, clock.now());
    fakes.stepUpSubjects.set(key, subject);
  };
  const inUse = () => {
    const state = app.get<Connections>(CONNECTIONS).stateOf(marketOf().marketId, 'abn-lookup');
    return state.source === 'none' ? state.reason : state.values.get('guid');
  };

  it('saves, replaces, restores, removes and forgets a key, and shows it nowhere', async () => {
    const { headers, session } = sessionOf(ADMIN, 1);
    const save = async (guid: string, expectedVersion: number) => {
      const drafted = await call('post', '/abn-lookup/drafts', headers, {
        values: { guid },
        expectedVersion,
      });
      expect(drafted.status).toBe(201);
      const { id: draftId, subject } = drafted.body as { id: string; subject: string };
      const early = await call('post', `/drafts/${draftId}/apply`, headers);
      expect([early.status, early.body]).toMatchObject([
        403,
        { code: 'second-factor.required', details: { actionKey: SETTINGS_CONNECTIONS_STEP_UP } },
      ]);
      prove(session, subject);
      const applied = await call('post', `/drafts/${draftId}/apply`, headers);
      expect([applied.status, applied.body]).toEqual([
        200,
        { service: 'abn-lookup', version: expectedVersion + 1 },
      ]);
    };
    const command = async (name: 'restore' | 'remove' | 'leaked') => {
      const page = await call('get', '', headers);
      const row = (
        page.body as { services: { service: string; version: number; subjects: never }[] }
      ).services.find(({ service }) => service === 'abn-lookup');
      prove(session, row!.subjects[name]);
      const done = await call('post', `/abn-lookup/${name}`, headers, {
        expectedVersion: row!.version,
      });
      expect(done.status).toBe(200);
    };

    await save(FIRST, 0);
    expect(inUse()).toBe(FIRST);
    await save(SECOND, 1);
    expect(inUse()).toBe(SECOND);

    const page = await call('get', '', headers);
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toMatchObject({
      storage: 'file',
      services: [
        { service: 'google-sign-in', version: 0, source: 'none' },
        { service: 'facebook-sign-in', version: 0, source: 'none' },
        {
          ...{ service: 'abn-lookup', version: 2, source: 'panel', lastAction: 'replaced' },
          fields: [{ code: 'guid', kind: 'secret', hint: '89cd', value: null, optional: false }],
          restorableUntil: START.add({ hours: 24 }).toString(),
        },
        { service: 'mapbox-maps', source: 'none' },
        { service: 'mapbox-search', source: 'none' },
        { service: 'claude-bedrock', source: 'none', reason: 'not-set' },
        { service: 'claude-anthropic', source: 'none', reason: 'not-set' },
        { service: 'mondapac-intelligence', source: 'none', reason: 'not-set' },
        { service: 'stripe', source: 'none', reason: 'not-set', mustAnswer: true, tested: true },
        { service: 'stripe-webhooks', source: 'none', reason: 'not-set', tested: false },
        {
          ...{ service: 'mondapac-drive', source: 'none' },
          blockedBy: 'settings.connection-high-risk',
        },
        { service: 'uber-direct', source: 'none' },
        { service: 'zoom2u', source: 'none' },
        { service: 'doordash-drive', source: 'none' },
        { service: 'auspost', source: 'none' },
        {
          ...{ service: 'amazon-ses', source: 'none', mustAnswer: true },
          blockedBy: 'settings.connection-high-risk',
        },
      ],
    });
    // A test of the key in use, a refused key, and a service that is down.
    const test = () => call('post', '/abn-lookup/test', headers);
    const tested = await test();
    expect([tested.status, tested.body]).toMatchObject([200, { outcome: 'working' }]);
    expect(asked).toEqual([FIRST, SECOND, SECOND]);
    const third = { values: { guid: FIRST }, expectedVersion: 2 };
    for (const [state, code] of [
      ['refused', 'settings.connection-refused'],
      ['down', 'settings.connection-no-answer'],
    ] as const) {
      register = state;
      const stopped = await call('post', '/abn-lookup/drafts', headers, third);
      expect([stopped.status, stopped.body]).toMatchObject([409, { code }]);
      expect((await test()).status).toBe(200);
    }
    register = 'working';

    await command('restore');
    expect(inUse()).toBe(FIRST);
    await command('remove');
    expect(inUse()).toBe('removed');
    await command('leaked');
    const history = await call('get', '/abn-lookup/history', headers);
    expect(
      (history.body as { changes: { action: string }[] }).changes.map(({ action }) => action),
    ).toEqual(['leaked', 'removed', 'restored', 'replaced', 'saved']);

    // The wrong form, an unknown field, a value beside the values, and as the version.
    const bad: [string, object][] = [
      ['/abn-lookup/drafts', { values: { guid: WRONG }, expectedVersion: 5 }],
      ['/abn-lookup/drafts', { values: { [WRONG]: WRONG }, expectedVersion: 5 }],
      ['/abn-lookup/drafts', { values: { guid: FIRST }, guid: WRONG, expectedVersion: 5 }],
      ['/abn-lookup/drafts', { values: WRONG, expectedVersion: 5 }],
      ['/abn-lookup/drafts', { values: { guid: FIRST }, expectedVersion: WRONG }],
      ['/abn-lookup/remove', { expectedVersion: 5, note: WRONG }],
    ];
    for (const [at, body] of bad) expect((await call('post', at, headers, body)).status).toBe(400);
    // In the address: a key pasted as the service or the draft, or into a path that does not exist.
    for (const at of [`/${WRONG}/leaked`, `/drafts/${WRONG}/apply`, `/abn-lookup/${WRONG}`]) {
      const body = at.endsWith('/leaked') ? { expectedVersion: 5 } : {};
      const answer = await call('post', at, headers, body);
      expect([at, answer.status]).toEqual([at, 404]);
      // Nest tells the caller of an unknown route its own address; that one must only stay out of the log.
      if (at.startsWith('/abn-lookup/')) answers.pop();
    }
    // A courier's keys are refused here, and stay out of every record like the others.
    const courier = {
      'api-key': `${WRONG}-courier-key`,
      'webhook-secret': `${WRONG}-courier-hook`,
    };
    const refused = await call('post', '/mondapac-drive/drafts', headers, {
      values: courier,
      expectedVersion: 0,
    });
    expect([refused.status, refused.body]).toMatchObject([
      409,
      { code: 'settings.connection-high-risk' },
    ]);
    // The hourly clean-up, with a draft to erase.
    const drafts = { values: { guid: FIRST }, expectedVersion: 5 };
    expect((await call('post', '/abn-lookup/drafts', headers, drafts)).status).toBe(201);
    clock.set(START.add({ hours: 25 }));
    const system = testCallContext(marketOf(), 'system', 'connect-erase-01');
    expect(await app.get(EraseExpiredConnections).execute(system, {})).toMatchObject({
      value: { erased: 1 },
    });

    const seen = {
      ...{ answers, logLines, audits: fakes.audits, events: fakes.events, mails: fakes.mails },
      security: fakes.securityEvents,
      stored: [store.sets, store.records, store.changes, store.kept],
    };
    expect(fakes.audits.map(({ action }) => action)).toContain('settings.connection.changed');
    expect(logLines.some((line) => JSON.stringify(line).includes('connections.opened'))).toBe(true);
    for (const [place, held] of Object.entries(seen)) {
      const text = inspect(held, { depth: 20, maxStringLength: null, maxArrayLength: null });
      for (const secret of [FIRST, SECOND, WRONG, wrappingKey]) {
        expect([place, text.includes(secret)]).toEqual([place, false]);
      }
    }
  });

  it('refuses a key for the whole site while the stack hosts two Markets, and repeats none of it', async () => {
    const { headers } = sessionOf(ADMIN, 4);
    const both = TEST_MARKETS.map((one) => testMarketContext(one, PLATFORM_TENANT_ID));
    // Several modules have one of their own; this is the one the connections ask.
    const asks = app.select(SettingsModule).get(HostedMarketContexts, { strict: true });
    const hosted = jest.spyOn(asks, 'all').mockReturnValue(both);
    for (const [service, values] of [
      ['google-sign-in', { 'client-id': SITE_ID, 'client-secret': SITE_SECRET }],
      ['facebook-sign-in', { 'app-id': '1234567890123456', 'app-secret': 'ab'.repeat(16) }],
    ] as const) {
      const drafted = await call('post', `/${service}/drafts`, headers, {
        values,
        expectedVersion: 0,
      });
      expect([service, drafted.status, drafted.body]).toMatchObject([
        service,
        409,
        { code: 'settings.connection-shared-by-markets' },
      ]);
    }
    hosted.mockRestore();
    expect(store.sets.size).toBe(0);
    expect(asked).toEqual([]);
    const text = inspect([answers, logLines, fakes.audits], { depth: 20, maxStringLength: null });
    expect(text.includes(SITE_SECRET)).toBe(false);
    expect(text.includes('ab'.repeat(16))).toBe(false);
  });

  it('gives the site and the panel their own public map token, and none once it is taken away', async () => {
    const { headers, session } = sessionOf(ADMIN, 4);
    const [site, panel] = [`pk.site-${'s'.repeat(30)}`, `pk.panel-${'p'.repeat(30)}`];
    // The site's server asks without a session.
    const maps = async () => {
      const get = (at: string, more: Record<string, string>) =>
        request(app.getHttpServer())
          .get(at)
          .set({ 'x-market-id': code, ...more });
      const forSite = await get('/shipping/map-key', {});
      expect([forSite.status, forSite.headers['cache-control']]).toEqual([200, 'no-store']);
      const admin = { ...panelHeaders(code, 'admin'), cookie: headers.cookie! };
      const forPanel = await get('/dashboard/admin/seller-map/street-map', admin);
      expect([forPanel.status, forPanel.headers['cache-control']]).toEqual([200, 'no-store']);
      return [forSite.body, forPanel.body] as unknown[];
    };
    const none = { token: null, style: null, searchCountry: null };
    const noStyles = { token: null, lightStyle: null, darkStyle: null };
    const drawn = app.get(MarketRegistry).get(marketOf().marketId).sellerMap?.mapboxEnabled;
    // Nothing was ever saved: each uses what its own server holds.
    expect(await maps()).toEqual([
      { state: 'server', ...none },
      { state: drawn ? 'server' : 'off', ...noStyles },
    ]);

    const values = { 'site-token': site, 'panel-token': panel };
    for (const secret of [`sk.${'s'.repeat(40)}`, `pk.${'s'.repeat(30)} x`]) {
      const wrong = { values: { ...values, 'site-token': secret }, expectedVersion: 0 };
      const refused = await call('post', '/mapbox-maps/drafts', headers, wrong);
      expect([refused.status, refused.text.includes(secret)]).toEqual([400, false]);
    }
    const drafted = await call('post', '/mapbox-maps/drafts', headers, {
      values,
      expectedVersion: 0,
    });
    expect(drafted.status).toBe(201);
    const draft = drafted.body as { id: string; subject: string };
    prove(session, draft.subject);
    expect((await call('post', `/drafts/${draft.id}/apply`, headers)).status).toBe(200);
    expect(await maps()).toEqual([
      {
        ...{ state: 'panel', token: site, searchCountry: null },
        style: 'mapbox://styles/mapbox/streets-v12',
      },
      drawn
        ? {
            ...{ state: 'panel', token: panel },
            lightStyle: 'mapbox://styles/mapbox/light-v11',
            darkStyle: 'mapbox://styles/mapbox/dark-v11',
          }
        : { state: 'off', ...noStyles },
    ]);

    const page = await call('get', '', headers);
    const row = (
      page.body as { services: { service: string; subjects: { leaked: string } }[] }
    ).services.find(({ service }) => service === 'mapbox-maps');
    prove(session, row!.subjects.leaked);
    const leaked = await call('post', '/mapbox-maps/leaked', headers, { expectedVersion: 1 });
    expect(leaked.status).toBe(200);
    expect(await maps()).toEqual([
      { state: 'off', ...none },
      { state: 'off', ...noStyles },
    ]);
    const written = inspect([logLines, fakes.audits, fakes.events], { depth: 20 });
    expect([written.includes(site), written.includes(panel)]).toEqual([false, false]);
  });

  it('keeps the token of the address search to itself, and apart from the tokens of the maps', async () => {
    const { headers, session } = sessionOf(ADMIN, 5);
    const enter = (service: string, values: object, expectedVersion: number) =>
      call('post', `/${service}/drafts`, headers, { values, expectedVersion });
    const apply = async (drafted: request.Response) => {
      const draft = drafted.body as { id: string; subject: string };
      prove(session, draft.subject);
      const applied = await call('post', `/drafts/${draft.id}/apply`, headers);
      return applied.status === 200 ? 200 : (applied.body as object);
    };
    const save = async (service: string, values: object, expectedVersion = 0) => {
      const drafted = await enter(service, values, expectedVersion);
      return drafted.status === 201 ? apply(drafted) : (drafted.body as object);
    };
    const country = async () => {
      const answer = await request(app.getHttpServer())
        .get('/shipping/map-key')
        .set({ 'x-market-id': code });
      answers.push([answer.status, answer.headers, answer.text]);
      return (answer.body as { searchCountry: string | null }).searchCountry;
    };
    const [map, token] = [`pk.map-${'m'.repeat(30)}`, `pk.search-${'k'.repeat(30)}`];
    const used = (field: string) => ({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: `values.${field}`, code: 'used-elsewhere' }] },
    });
    const maps = { 'site-token': map, 'panel-token': map };

    expect(await country()).toBeNull();
    expect(await save('mapbox-search', { token })).toBe(200);
    // Every browser gets a map's token: neither may be the other.
    expect(await save('mapbox-maps', { ...maps, 'panel-token': token })).toEqual(
      used('panel-token'),
    );
    expect(await save('mapbox-maps', maps)).toBe(200);
    const again = { values: { token: map }, expectedVersion: 1 };
    expect((await call('post', '/mapbox-search/drafts', headers, again)).body).toEqual(
      used('token'),
    );
    const own = app.get(MarketRegistry).get(marketOf().marketId).customers?.address?.countryCode;
    expect(await country()).toBe(own?.toLowerCase() ?? null);
    // Two sets entered while neither is in force: the second one stops when it is applied.
    const next = `pk.next-${'n'.repeat(30)}`;
    const [first, second] = [
      await enter('mapbox-search', { token: next }, 1),
      await enter('mapbox-maps', { 'site-token': next }, 1),
    ];
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await apply(first)).toBe(200);
    expect(await apply(second)).toEqual(used('site-token'));
    // A restore, too: meanwhile a map took the token of before.
    expect(await save('mapbox-maps', { 'site-token': token }, 1)).toBe(200);
    prove(session, 'restore:mapbox-search:2');
    const restored = await call('post', '/mapbox-search/restore', headers, { expectedVersion: 2 });
    expect(restored.body).toEqual(used('token'));
    const said = inspect([answers, logLines, fakes.audits, fakes.events], { depth: 20 });
    expect([said.includes(token), said.includes(next)]).toEqual([false, false]);
  });

  it('keeps an AI key unused until its account is confirmed, switches nothing on, and shows it nowhere', async () => {
    const { headers, session } = sessionOf(ADMIN, 4);
    const models = app.get(ModelGateway);
    const callable = () => models.callable(marketOf().marketId, 'anthropic-api');
    const draft = (service: string, value: string, expectedVersion = 0) =>
      call('post', `/${service}/drafts`, headers, {
        values: { 'api-key': value },
        expectedVersion,
      });
    const row = async () => {
      const page = await call('get', '', headers);
      return (page.body as { services: Record<string, unknown>[] }).services.find(
        ({ service }) => service === 'claude-anthropic',
      )!;
    };
    expect(callable()).toBe(false);
    const drafted = await draft('claude-anthropic', AI_KEY);
    expect(drafted.status).toBe(201);
    expect(asked).toEqual([AI_KEY]);
    const { id: draftId, subject } = drafted.body as { id: string; subject: string };
    prove(session, subject);
    expect((await call('post', `/drafts/${draftId}/apply`, headers)).status).toBe(200);
    expect(await row()).toMatchObject({
      ...{ source: 'panel', needsAccount: true, accountConfirmed: false, inUse: 'off' },
      fields: [{ code: 'api-key', kind: 'secret', hint: AI_KEY.slice(-4) }],
    });
    expect(callable()).toBe(false);

    const confirm = () =>
      call('post', '/claude-anthropic/confirm', headers, { expectedVersion: 1 });
    expect((await confirm()).status).toBe(403);
    prove(session, ((await row()).subjects as { confirm: string }).confirm);
    expect((await confirm()).body).toEqual({ service: 'claude-anthropic', version: 2 });
    expect(callable()).toBe(true);
    // The AI features have their own switches, and a key moves none of them.
    expect(await row()).toMatchObject({ accountConfirmed: true, inUse: 'off' });

    // A live route's key is not kept in a pilot's file.
    const live = await draft('claude-bedrock', `${AI_KEY}-live`);
    expect([live.status, live.body]).toMatchObject([
      409,
      { code: 'settings.connection-high-risk' },
    ]);
    const seen = {
      ...{ answers, logLines, audits: fakes.audits, events: fakes.events, mails: fakes.mails },
      stored: [store.sets, store.records, store.changes, store.kept],
    };
    const text = inspect(seen, { depth: 20, maxStringLength: null, maxArrayLength: null });
    expect(text).not.toContain(AI_KEY);
  });

  it('asks for a session, the CSRF token and the protected permission', async () => {
    const draft = { values: { guid: FIRST }, expectedVersion: 0 };
    expect((await call('get', '', {})).status).toBe(401);
    const { headers } = sessionOf(ADMIN, 2);
    const noToken = { cookie: headers.cookie! };
    expect((await call('post', '/abn-lookup/drafts', noToken, draft)).status).toBe(403);
    const viewer = sessionOf(VIEWER, 3).headers;
    for (const answer of [
      await call('get', '', viewer),
      await call('get', '/abn-lookup/history', viewer),
      await call('post', '/abn-lookup/drafts', viewer, draft),
      await call('post', '/abn-lookup/leaked', viewer, { expectedVersion: 0 }),
      await call('post', '/abn-lookup/test', viewer),
      await call('post', '/claude-anthropic/confirm', viewer, { expectedVersion: 0 }),
      await call('post', `/drafts/${id(1)}/apply`, viewer),
    ]) {
      expect([answer.status, (answer.body as { code: string }).code]).toEqual([
        403,
        'access.denied',
      ]);
    }
    expect(store.sets.size).toBe(0);
    expect(asked).toEqual([]);
    expect((await call('post', '/no-such-service/drafts', headers, draft)).status).toBe(404);
  });
});
