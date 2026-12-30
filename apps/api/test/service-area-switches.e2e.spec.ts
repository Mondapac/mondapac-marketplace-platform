import { LiveCourierSwitches } from '../src/platform/market-config/courier-switches';
import { readNoSwitches } from './support/courier-keys';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AREA_SELLER_COUNTS } from '../src/modules/sellers/application/ports/area-seller-counts';
import { AREA_WAITING_STORE } from '../src/modules/sellers/application/ports/area-waiting';
import { SERVICE_AREA_SET_LOCK } from '../src/modules/sellers/application/ports/service-area-set-lock';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { SERVICE_AREA_STORE } from '../src/platform/market-config/service-area-store';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { InMemoryServiceAreaStore } from './support/in-memory-service-area-store';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The switches and History of the admin Service areas page over HTTP (ADR-0060 phase 2):
// `GET sellers/admin/service-areas/switches`, `PUT .../:code/switch` and `GET .../history`, with
// the real guards (session, CSRF, step-up), controller, gate and use cases on both Market
// fixtures. Identity's ports are in-memory fakes; the ServiceArea store is in memory (the SQL is
// test/db/service-area-store.db-spec.ts).

const START = Temporal.Instant.from('2026-12-19T06:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const STEP_UP = 'sellers.service-area.switch';

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xd000 + n)}`);
const sessionId = (n: number) => `01990000-0000-7000-8000-${n12(0xf600 + n)}`;
const ROOT = accountId(1);
const VIEWER = accountId(2);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('admin service area switches over HTTP (ADR-0060 phase 2)', () => {
  let app: NestExpressApplication;
  let store: InMemoryServiceAreaStore;
  const locks: string[] = [];
  const http = () => request(app.getHttpServer());

  async function boot(env: Record<string, string> = {}) {
    ({ app } = await createTestApp({
      env,
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(SERVICE_AREA_STORE)
          .useValue(store)
          .overrideProvider(SERVICE_AREA_SET_LOCK)
          .useValue({
            lock: (_market: unknown, mode: string) => {
              locks.push(mode);
              return Promise.resolve();
            },
          })
          .overrideProvider(AREA_SELLER_COUNTS)
          .useValue({ countsOf: () => Promise.resolve(new Map([['harbour', 3]])) })
          .overrideProvider(AREA_WAITING_STORE)
          .useValue({ waitingByPostcode: () => Promise.resolve(new Map([['7000', 2]])) }),
    }));
    // No database here, so the switches of the couriers were never read.
    readNoSwitches(app.get(LiveCourierSwitches));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'acts-0001'), {});
    const marketId = code as AccountState['marketId'];
    for (const [n, idOf, seedCode] of [
      [1, ROOT, 'platform-administrator'],
      [2, VIEWER, 'viewer'],
    ] as const) {
      fakes.seedAccount({
        id: idOf,
        marketId,
        population: 'admin',
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe600 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      fakes.factors.set(idOf, {
        id: id<'SecondFactor'>(`01990000-0000-7000-8000-${n12(0xf700 + n)}`),
        marketId,
        accountId: idOf,
        state: 'active',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: START,
        lockedAt: null,
        createdAt: START,
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
        version: 1,
      });
    }
    store.put(marketOf(code), {
      code: 'harbour',
      region: 'R1',
      version: 1,
      postcodes: ['4000-4009', '4205'],
    });
  }

  function sessionHeaders(code: string, account: Id<'Account'>, n: number, proved = true) {
    const issued = tokens.issue();
    if (proved) fakes.stepUpProofs.set(`${code}|${sessionId(n)}|${STEP_UP}`, clock.now());
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(sessionId(n)),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const get = (code: string, path: string, headers: Record<string, string>) =>
    http()
      .get(`/sellers/admin/service-areas/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .set('cookie', headers.cookie!);
  const put = (code: string, area: string, headers: Record<string, string>, body: unknown) =>
    http()
      .put(`/sellers/admin/service-areas/${area}/switch`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .set('cookie', headers.cookie!)
      .set({ 'x-csrf-token': headers['x-csrf-token']! })
      .send(body as object);

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    store = new InMemoryServiceAreaStore();
    locks.length = 0;
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the three routes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(document.paths['/sellers/admin/service-areas/switches']).toHaveProperty('get');
    expect(document.paths['/sellers/admin/service-areas/history']).toHaveProperty('get');
    expect(document.paths['/sellers/admin/service-areas/{code}/switch']).toHaveProperty('put');
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('lists the areas, switches delivery on with a fresh code and shows it in History', async () => {
      await boot();
      await seeded(code);

      const listed = await get(code, 'switches', sessionHeaders(code, ROOT, 1));
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toEqual({
        canManage: true,
        regions: expect.any(Array) as unknown[],
        fleets: expect.arrayContaining([
          // Every courier starts switched off in Australia.
          { code: 'mondapac_drive', name: expect.any(String) as string, enabled: code !== 'AU' },
        ]) as unknown[],
        areas: [
          {
            code: 'harbour',
            region: 'R1',
            sellerOnboardingEnabled: false,
            deliveryEnabled: false,
            version: 1,
            postcodes: ['4000-4009', '4205'],
            postcodeCount: 11,
            sellerCount: 3,
            waitingCount: 0,
          },
        ],
        // Numbers only: never who waits.
        waitingOutside: { count: 2, postcodes: [{ postcode: '7000', count: 2 }] },
      });

      const changed = await put(code, 'harbour', sessionHeaders(code, ROOT, 2), {
        switch: 'delivery',
        on: true,
        expectedVersion: 1,
      });
      expect(changed.status).toBe(200);
      expect(changed.body).toEqual({
        code: 'harbour',
        sellerOnboardingEnabled: false,
        deliveryEnabled: true,
        version: 2,
        changed: true,
      });
      expect(locks).toEqual(['exclusive']);

      const history = await get(code, 'history?area=harbour', sessionHeaders(code, VIEWER, 3));
      expect(history.status).toBe(200);
      expect(history.body).toEqual({
        entries: [
          {
            code: 'harbour',
            version: 2,
            change: 'switched',
            before: { switch: 'delivery', on: false },
            after: { switch: 'delivery', on: true },
            changedAt: START.toString(),
            changedBy: 'Person 1',
            bySystem: false,
            note: null,
          },
        ],
      });

      const stale = await put(code, 'harbour', sessionHeaders(code, ROOT, 4), {
        switch: 'delivery',
        on: false,
        expectedVersion: 1,
      });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'conflict.stale' });
    });

    it('asks for a fresh two-step code and changes nothing without one', async () => {
      await boot();
      await seeded(code);
      const refused = await put(code, 'harbour', sessionHeaders(code, ROOT, 1, false), {
        switch: 'sellerOnboarding',
        on: true,
        expectedVersion: 1,
      });
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
      expect(store.area(marketOf(code), 'harbour')?.sellerOnboardingEnabled).toBe(false);
      expect(store.history).toEqual([]);
    });

    it('lets a viewer read but not switch', async () => {
      await boot();
      await seeded(code);
      const listed = await get(code, 'switches', sessionHeaders(code, VIEWER, 1));
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ canManage: false });
      const refused = await put(code, 'harbour', sessionHeaders(code, VIEWER, 2), {
        switch: 'delivery',
        on: true,
        expectedVersion: 1,
      });
      expect(refused.status).toBe(403);
      expect(store.history).toEqual([]);
    });

    it('answers 404 for an unknown area and 400 for a bad body', async () => {
      await boot();
      await seeded(code);
      const missing = await put(code, 'nowhere', sessionHeaders(code, ROOT, 1), {
        switch: 'delivery',
        on: true,
        expectedVersion: 1,
      });
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({ code: 'service-area.not-found' });
      const bad = await put(code, 'harbour', sessionHeaders(code, ROOT, 2), {
        switch: 'delivery',
        on: 'yes',
        expectedVersion: 1,
      });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({ code: 'validation.failed' });
    });
  });
});
