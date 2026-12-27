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
import { SERVICE_AREA_SET_LOCK } from '../src/modules/sellers/application/ports/service-area-set-lock';
import { SELLER_AREA_STAMPS } from '../src/modules/sellers/application/ports/seller-area-stamps';
import { InMemorySellerAreaStamps } from './support/in-memory-seller-area-stamps';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { SERVICE_AREA_STORE } from '../src/platform/market-config/service-area-store';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { InMemoryServiceAreaStore } from './support/in-memory-service-area-store';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Add, edit and archive a service area over HTTP (ADR-0060 phase 3): `GET
// sellers/admin/service-areas/:code/form`, `POST .../check`, `POST ...`, `PUT .../:code` and
// `POST .../:code/archive`, with the real guards (session, CSRF, step-up), controller, gate, use
// cases, the Market's postcode rules and the bundled postal-area files on both Market fixtures.
// Identity's ports are in-memory fakes; the ServiceArea store is in memory (the SQL is
// test/db/service-area-store.db-spec.ts).

const START = Temporal.Instant.from('2026-12-19T06:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const STEP_UP = 'sellers.service-area.save';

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

/** Each fixture's region and postcodes (its real pattern and region table apply). */
const DATA = {
  AU: { region: 'QLD', held: ['4000-4009'], free: ['4208-4230'], taken: '4005', leaves: '4001' },
  ZZ: {
    region: 'ZA',
    held: ['1000001-1000002'],
    free: ['3000001-3000003'],
    taken: '1000002',
    leaves: '1000001',
  },
} as const;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

// The AU file is read and checked on each save that builds an outline (about 2 s).
jest.setTimeout(30_000);

describe('admin service area editor over HTTP (ADR-0060 phase 3)', () => {
  let app: NestExpressApplication;
  let store: InMemoryServiceAreaStore;
  const locks: string[] = [];
  const sellerCounts = new Map<string, number>();
  let stamps = new InMemorySellerAreaStamps();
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
          .useValue({ countsOf: () => Promise.resolve(new Map(sellerCounts)) })
          .overrideProvider(SELLER_AREA_STAMPS)
          .useValue(stamps),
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
      names: { en: 'Harbour' },
      region: DATA[code as keyof typeof DATA].region,
      version: 1,
      postcodes: [...DATA[code as keyof typeof DATA].held],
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

  const send = (
    code: string,
    method: 'post' | 'put',
    path: string,
    headers: Record<string, string>,
    body: unknown,
  ) =>
    http()
      [method](`/sellers/admin/service-areas${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .set('cookie', headers.cookie!)
      .set({ 'x-csrf-token': headers['x-csrf-token']! })
      .send(body as object);
  const get = (code: string, path: string, headers: Record<string, string>) =>
    http()
      .get(`/sellers/admin/service-areas${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .set('cookie', headers.cookie!);

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    store = new InMemoryServiceAreaStore();
    locks.length = 0;
    sellerCounts.clear();
    stamps = new InMemorySellerAreaStamps();
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the five routes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(document.paths['/sellers/admin/service-areas/{code}/form']).toHaveProperty('get');
    expect(document.paths['/sellers/admin/service-areas/check']).toHaveProperty('post');
    expect(document.paths['/sellers/admin/service-areas']).toHaveProperty('post');
    expect(document.paths['/sellers/admin/service-areas/{code}']).toHaveProperty('put');
    expect(document.paths['/sellers/admin/service-areas/{code}/archive']).toHaveProperty('post');
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const d = DATA[code];

    it('checks, adds, reads, edits and archives an area with a fresh code each save', async () => {
      await boot();
      await seeded(code);

      const checked = await send(code, 'post', '/check', sessionHeaders(code, ROOT, 1, false), {
        name: 'Gold Coast',
        region: d.region,
        postcodes: [...d.free, d.taken],
      });
      expect(checked.status).toBe(200);
      expect(checked.headers['cache-control']).toBe('no-store');
      expect(checked.body).toEqual({
        entries: [...d.free],
        postcodeCount: expect.any(Number) as number,
        problems: [{ entry: d.taken, code: 'taken', area: 'harbour' }],
        sellerCount: 0,
        shrinks: false,
        movesSellers: false,
        sellers: { moveCount: 0, moves: [], unplacedCount: 0, unplaced: [] },
        outline: expect.objectContaining({
          boundary: expect.objectContaining({ type: 'MultiPolygon' }) as unknown,
          postalAreas: expect.any(Number) as number,
          tooLarge: false,
        }) as unknown,
      });

      // A fleet the Market does not offer for city areas is refused (Australia Post serves
      // outside them; phase 5).
      const badFleet = await send(code, 'post', '', sessionHeaders(code, ROOT, 2), {
        code: 'gold-coast',
        name: 'Gold Coast',
        region: d.region,
        postcodes: [...d.free],
        fleets: ['auspost'],
      });
      expect(badFleet.status).toBe(400);
      expect(badFleet.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'fleets', code: 'value' }] },
      });
      expect(store.area(marketOf(code), 'gold-coast')).toBeUndefined();

      const created = await send(code, 'post', '', sessionHeaders(code, ROOT, 2), {
        code: 'gold-coast',
        name: 'Gold Coast',
        region: d.region,
        postcodes: [...d.free],
        fleets: ['mondapac_drive'],
      });
      expect(created.status).toBe(201);
      expect(created.body).toEqual({ code: 'gold-coast', version: 1, changed: true });
      expect(store.outlines.has(`${code}:gold-coast`)).toBe(true);

      const form = await get(code, '/gold-coast/form', sessionHeaders(code, VIEWER, 3));
      expect(form.status).toBe(200);
      expect(form.body).toEqual({
        code: 'gold-coast',
        name: 'Gold Coast',
        region: d.region,
        postcodes: [...d.free],
        version: 1,
        sellerCount: 0,
        regions: expect.arrayContaining([d.region]) as unknown[],
        fleets: ['mondapac_drive'],
        fleetOptions: expect.arrayContaining([
          // Every courier starts switched off in Australia.
          { code: 'mondapac_drive', name: expect.any(String) as string, enabled: code !== 'AU' },
        ]) as unknown[],
      });
      expect(
        (form.body as { fleetOptions: { code: string }[] }).fleetOptions.map((f) => f.code),
      ).not.toContain('auspost');

      const edited = await send(code, 'put', '/gold-coast', sessionHeaders(code, ROOT, 4), {
        expectedVersion: 1,
        name: 'Gold Coast City',
        region: d.region,
        postcodes: [...d.free],
        fleets: [],
      });
      expect(edited.status).toBe(200);
      expect(edited.body).toEqual({ code: 'gold-coast', version: 2, changed: true });
      expect(store.area(marketOf(code), 'gold-coast')?.fleets).toEqual([]);
      expect(store.history.at(-1)).toMatchObject({
        change: 'fleets',
        before: { name: 'Gold Coast', fleets: ['mondapac_drive'] },
        after: { name: 'Gold Coast City', fleets: [] },
      });

      const archived = await send(
        code,
        'post',
        '/gold-coast/archive',
        sessionHeaders(code, ROOT, 5),
        { expectedVersion: 2 },
      );
      expect(archived.status).toBe(200);
      expect(archived.body).toEqual({ code: 'gold-coast', version: 3, changed: true });
      expect(locks).toEqual(['exclusive', 'exclusive', 'exclusive']);
      const gone = await get(code, '/gold-coast/form', sessionHeaders(code, ROOT, 6));
      expect(gone.status).toBe(404);
    });

    it('asks for a fresh two-step code and adds nothing without one', async () => {
      await boot();
      await seeded(code);
      const refused = await send(code, 'post', '', sessionHeaders(code, ROOT, 1, false), {
        code: 'gold-coast',
        name: 'Gold Coast',
        region: d.region,
        postcodes: [...d.free],
      });
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
      expect(store.area(marketOf(code), 'gold-coast')).toBeUndefined();
    });

    it('answers 409 with the refused entries, the sellers that would move and a taken code', async () => {
      await boot();
      await seeded(code);
      const taken = await send(code, 'post', '', sessionHeaders(code, ROOT, 1), {
        code: 'bay',
        name: 'Bay',
        region: d.region,
        postcodes: [d.taken],
      });
      expect(taken.status).toBe(409);
      expect(taken.body).toEqual({
        statusCode: 409,
        code: 'service-area.postcodes-refused',
        details: { problems: [{ entry: d.taken, code: 'taken', area: 'harbour' }] },
      });
      // A seller whose postcode the shrink drops moves out: the save needs a reason (ADR-0060
      // decision 7), and the archive dialog lists the area's sellers first.
      stamps.put(marketOf(code), {
        sellerId: 'seller-1',
        operatingPostcode: d.leaves,
        serviceAreaCode: 'harbour',
        storeName: 'Corner Grocer',
      });
      const shrink = await send(code, 'put', '/harbour', sessionHeaders(code, ROOT, 2), {
        expectedVersion: 1,
        name: 'Harbour',
        region: d.region,
        postcodes: [d.taken],
      });
      expect(shrink.status).toBe(409);
      expect(shrink.body).toMatchObject({
        code: 'service-area.reason-required',
        details: { moveCount: 1 },
      });
      const listed = await get(code, '/harbour/archive-check', sessionHeaders(code, ROOT, 2));
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toEqual({
        code: 'harbour',
        version: 1,
        sellers: {
          moveCount: 1,
          moves: [
            { sellerId: 'seller-1', storeName: 'Corner Grocer', direction: 'out', otherArea: null },
          ],
          unplacedCount: 0,
          unplaced: [],
        },
      });
      expect(
        (await get(code, '/harbour/archive-check', sessionHeaders(code, VIEWER, 2))).status,
      ).toBe(403);
      const reused = await send(code, 'post', '', sessionHeaders(code, ROOT, 3), {
        code: 'harbour',
        name: 'H',
        region: d.region,
        postcodes: [...d.free],
      });
      expect(reused.status).toBe(409);
      expect(reused.body).toMatchObject({ code: 'service-area.code-taken' });
    });

    it('lets a viewer read the form but neither check nor save', async () => {
      await boot();
      await seeded(code);
      expect((await get(code, '/harbour/form', sessionHeaders(code, VIEWER, 1))).status).toBe(200);
      const check = await send(code, 'post', '/check', sessionHeaders(code, VIEWER, 2), {
        name: 'X',
        region: null,
        postcodes: [...d.free],
      });
      expect(check.status).toBe(403);
      const save = await send(code, 'put', '/harbour', sessionHeaders(code, VIEWER, 3), {
        expectedVersion: 1,
        name: 'X',
        region: d.region,
        postcodes: [...d.held],
      });
      expect(save.status).toBe(403);
      expect(store.history).toEqual([]);
    });

    it('answers 400 for a bad body and 415 for a body that is not JSON', async () => {
      await boot();
      await seeded(code);
      const bad = await send(code, 'post', '', sessionHeaders(code, ROOT, 1), {
        code: 'Bay Area',
        name: 'Bay',
        region: d.region,
        postcodes: 'all',
      });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: {
          fields: [
            { path: 'postcodes', code: 'type' },
            { path: 'code', code: 'format' },
          ],
        },
      });
      const headers = sessionHeaders(code, ROOT, 2);
      const text = await http()
        .post('/sellers/admin/service-areas/check')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
        .set('cookie', headers.cookie)
        .set({ 'x-csrf-token': headers['x-csrf-token'], 'content-type': 'text/plain' })
        .send('name=x');
      expect(text.status).toBe(415);
    });
  });
});
