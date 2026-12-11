import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { startPhotoStudioReprocess } from '../src/modules/catalog/application/photo-cutout/studio-reprocess-admin';
import {
  DEFAULT_STUDIO_SETTINGS,
  PHOTO_STUDIO_REPOSITORY,
  type PhotoStudioRepository,
  type StudioJobRequest,
  type StudioSettings,
  type StudioSettingsRecord,
} from '../src/modules/catalog/application/ports/photo-studio.repository';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { AUTHENTICATOR, type Authenticator } from '../src/platform/authz/authenticator';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Re-process all (photo studio phase 3b) over HTTP, with the real guards, controller, gate and use
// cases on both Market fixtures. Identity's ports and the studio rows are in-memory fakes (the SQL
// is test/db/catalog-photo-studio.db-spec.ts).

const START = Temporal.Instant.from('2026-12-10T03:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const STEP_UP = 'catalog.photo-studio.reprocess';
const PATH = '/catalog/admin/photo-studio/reprocess';

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xb100 + n)}`);
const sessionId = (n: number) => `01990000-0000-7000-8000-${n12(0xf400 + n)}`;
const ROOT = accountId(1);
const VIEWER = accountId(2);

/** The settings, the photos and the queued jobs of each Market, in memory. */
class InMemoryStudio implements PhotoStudioRepository {
  readonly versions = new Map<string, StudioSettingsRecord[]>();
  /** Photo ids by Market; every fifth is legacy. */
  readonly photos = new Map<string, string[]>();
  readonly jobs: StudioJobRequest[] = [];
  readonly #queued = new Set<string>();
  on(market: string, settings: Partial<StudioSettings> = {}) {
    const list = this.versions.get(market) ?? [];
    const version = (list.at(-1)?.settings.version ?? 0) + 1;
    list.push({
      settings: { ...DEFAULT_STUDIO_SETTINGS, enabled: true, ...settings, version },
      createdAt: START,
      createdBy: ROOT,
    });
    this.versions.set(market, list);
  }
  #waiting(market: string, version: number) {
    return (this.photos.get(market) ?? [])
      .map((imageId, index) => ({ imageId, legacy: index % 5 === 0 }))
      .filter((p) => !this.#queued.has(`${p.imageId}|${version}`));
  }
  currentSettings: PhotoStudioRepository['currentSettings'] = (market) =>
    Promise.resolve(this.versions.get(market.marketId)?.at(-1)?.settings ?? null);
  currentSettingsRecord: PhotoStudioRepository['currentSettingsRecord'] = (market) =>
    Promise.resolve(this.versions.get(market.marketId)?.at(-1) ?? null);
  appendSettings: PhotoStudioRepository['appendSettings'] = () =>
    Promise.reject(new Error('not used'));
  cutoutRunsSince: PhotoStudioRepository['cutoutRunsSince'] = () => Promise.resolve(0);
  addMaster: PhotoStudioRepository['addMaster'] = () => Promise.reject(new Error('not used'));
  enqueue: PhotoStudioRepository['enqueue'] = () => Promise.reject(new Error('not used'));
  sellerCutoutsInMonth: PhotoStudioRepository['sellerCutoutsInMonth'] = () =>
    Promise.reject(new Error('not used'));
  cutoutCounted: PhotoStudioRepository['cutoutCounted'] = () =>
    Promise.reject(new Error('not used'));
  cutoutRequestsSince: PhotoStudioRepository['cutoutRequestsSince'] = () =>
    Promise.reject(new Error('not used'));
  reprocessCandidates: PhotoStudioRepository['reprocessCandidates'] = (market, work, page) =>
    Promise.resolve(
      this.#waiting(market.marketId, work.settingsVersion)
        .filter((p) => page.afterId === null || p.imageId > page.afterId)
        .slice(0, page.limit)
        .map((p) => ({
          imageId: p.imageId as Id<'ProductImage'>,
          productId: accountId(99) as unknown as Id<'Product'>,
          legacy: p.legacy,
        })),
    );
  countReprocessCandidates: PhotoStudioRepository['countReprocessCandidates'] = (market, work) => {
    const left = this.#waiting(market.marketId, work.settingsVersion);
    return Promise.resolve({ photos: left.length, legacy: left.filter((p) => p.legacy).length });
  };
  enqueueMany: PhotoStudioRepository['enqueueMany'] = (_market, jobs) => {
    this.jobs.push(...jobs);
    for (const job of jobs) this.#queued.add(`${job.imageId}|${job.settingsVersion}`);
    return Promise.resolve(jobs.length);
  };
}

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('Re-process all over HTTP (integration, photo studio 3b)', () => {
  let app: NestExpressApplication;
  let studio: InMemoryStudio;
  let audits: AuditEntry[];
  const http = () => request(app.getHttpServer());

  async function boot(env: Record<string, string> = {}) {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info', ...env },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(PHOTO_STUDIO_REPOSITORY)
          .useValue(studio)
          .overrideProvider(AUDIT_WRITER)
          .useValue({
            record: (_c: unknown, entry: AuditEntry) => {
              audits.push(entry);
              return Promise.resolve();
            },
          }),
    }));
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
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      fakes.factors.set(idOf, {
        id: id<'SecondFactor'>(`01990000-0000-7000-8000-${n12(0xf300 + n)}`),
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
  }

  function sessionHeaders(code: string, account: Id<'Account'>, n: number, { proved = true } = {}) {
    const issued = tokens.issue();
    if (proved) {
      fakes.stepUpProofs.set(`${code}|${sessionId(n)}|${STEP_UP}`, clock.now());
    }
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

  const headersOf = (code: string) => ({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
  const get = (code: string, headers: Record<string, string> | null) => {
    const call = http().get(PATH).set(headersOf(code));
    return headers === null ? call : call.set('cookie', headers.cookie!);
  };
  const post = (code: string, headers: Record<string, string> | null, body: unknown) => {
    const call = http().post(PATH).set(headersOf(code));
    if (headers === null) return call.send(body as object);
    return call.set(headers).send(body as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    studio = new InMemoryStudio();
    audits = [];
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the two routes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
      components: { schemas: Record<string, unknown> };
    };
    expect(document.paths[PATH]).toHaveProperty('get');
    expect(document.paths[PATH]).toHaveProperty('post');
    for (const schema of [
      'PhotoStudioReprocessDto',
      'PhotoStudioReprocessRequest',
      'PhotoStudioReprocessStartedDto',
    ]) {
      expect(document.components.schemas).toHaveProperty([schema]);
    }
  });

  const photosOf = (code: string, count: number) =>
    studio.photos.set(
      code,
      Array.from({ length: count }, (_, n) => `01990000-0000-7000-8000-${n12(0xa0000 + n)}`),
    );

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('reads the waiting photos and the rough time; a Viewer and a visitor cannot', async () => {
      await boot();
      await seeded(code);
      const off = await get(code, sessionHeaders(code, ROOT, 1));
      expect(off.status).toBe(200);
      expect(off.headers['cache-control']).toBe('no-store');
      expect(off.body).toEqual({
        studioEnabled: false,
        version: 0,
        waiting: 0,
        legacy: 0,
        cutoutMode: 'off',
        pressMax: 5000,
        estimateSeconds: 0,
      });
      studio.on(code, { cutoutMode: 'local-cpu' });
      photosOf(code, 10);
      const on = await get(code, sessionHeaders(code, ROOT, 2));
      expect(on.body).toEqual({
        studioEnabled: true,
        version: 1,
        waiting: 10,
        legacy: 2,
        cutoutMode: 'local-cpu',
        pressMax: 5000,
        estimateSeconds: 250,
      });
      expect((await get(code, sessionHeaders(code, VIEWER, 3))).status).toBe(403);
      expect((await get(code, null)).status).toBe(401);
    });

    it('queues every waiting photo with a fresh two-step proof and audits the press', async () => {
      await boot();
      await seeded(code);
      studio.on(code);
      photosOf(code, 450);
      const started = await post(code, sessionHeaders(code, ROOT, 4), { expectedVersion: 1 });
      expect(started.status).toBe(200);
      expect(started.headers['cache-control']).toBe('no-store');
      expect(started.body).toEqual({ version: 1, queued: 450, legacy: 90, remaining: 0 });
      expect(studio.jobs).toHaveLength(450);
      expect(studio.jobs.every((job) => job.priority === 2 && job.settingsVersion === 1)).toBe(
        true,
      );
      const pressed = audits.filter((a) => a.action.startsWith('catalog.'));
      expect(pressed).toHaveLength(1);
      expect(pressed[0]).toMatchObject({
        action: 'catalog.photo-studio.reprocess-started',
        targetId: 'market',
        before: { version: 1, waiting: 450 },
        after: { version: 1, requested: 450, stepUpVerifiedAt: START },
      });

      // Nothing waits any more: the press answers at once, asks no code and writes nothing.
      const again = await post(code, sessionHeaders(code, ROOT, 5, { proved: false }), {
        expectedVersion: 1,
      });
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ version: 1, queued: 0, legacy: 0, remaining: 0 });
      expect(audits.filter((a) => a.action.startsWith('catalog.'))).toHaveLength(1);
    });

    it('refuses without a proof, a stale version, the studio off, a bad body, a Viewer and a visitor', async () => {
      await boot();
      await seeded(code);
      const studioOff = await post(code, sessionHeaders(code, ROOT, 6), { expectedVersion: 1 });
      expect(studioOff.status).toBe(409);
      expect(studioOff.body).toMatchObject({ code: 'studio.off' });

      studio.on(code);
      photosOf(code, 3);
      const unproved = await post(code, sessionHeaders(code, ROOT, 7, { proved: false }), {
        expectedVersion: 1,
      });
      expect(unproved.status).toBe(403);
      expect(unproved.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
      const stale = await post(code, sessionHeaders(code, ROOT, 8), { expectedVersion: 2 });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'conflict.stale' });
      const bad = await post(code, sessionHeaders(code, ROOT, 9), { expectedVersion: 0 });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'expectedVersion', code: 'range' }] },
      });
      const extra = await post(code, sessionHeaders(code, ROOT, 10), {
        expectedVersion: 1,
        batch: 10,
      });
      expect(extra.status).toBe(400);
      const viewer = await post(code, sessionHeaders(code, VIEWER, 11), { expectedVersion: 1 });
      expect(viewer.status).toBe(403);
      expect(viewer.body).toMatchObject({ code: 'access.denied' });
      expect((await post(code, null, { expectedVersion: 1 })).status).toBe(401);
      // No CSRF header: refused before the use case (Hassan).
      const forged = await post(
        code,
        { cookie: sessionHeaders(code, ROOT, 12).cookie },
        {
          expectedVersion: 1,
        },
      );
      expect(forged.status).toBe(403);
      expect(forged.body).toMatchObject({ code: 'request.csrf' });
      expect(studio.jobs).toEqual([]);
      expect(audits.filter((a) => a.action.startsWith('catalog.'))).toEqual([]);
    });

    it('spends the proof on a press: a second press needs a new code (Hassan)', async () => {
      await boot();
      await seeded(code);
      studio.on(code);
      photosOf(code, 4);
      const session = sessionHeaders(code, ROOT, 13);
      expect((await post(code, session, { expectedVersion: 1 })).body).toMatchObject({
        queued: 4,
      });
      // More photos wait (for example a new upload); the same session presses again.
      studio.photos.get(code)!.push(`01990000-0000-7000-8000-${n12(0xaffff)}`);
      const second = await post(code, session, { expectedVersion: 1 });
      expect(second.status).toBe(403);
      expect(second.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
      expect(studio.jobs).toHaveLength(4);
      expect(audits.filter((a) => a.action.startsWith('catalog.'))).toHaveLength(1);
    });

    it('queues at most 5000 photos a press and says how many are left (Hassan)', async () => {
      await boot();
      await seeded(code);
      studio.on(code);
      photosOf(code, 5003);
      const started = await post(code, sessionHeaders(code, ROOT, 14), { expectedVersion: 1 });
      expect(started.status).toBe(200);
      expect(started.body).toMatchObject({ version: 1, queued: 5000, remaining: 3 });
      expect(studio.jobs).toHaveLength(5000);
      const pressed = audits.filter((a) => a.action.startsWith('catalog.'));
      expect(pressed).toHaveLength(1);
      expect(pressed[0]).toMatchObject({ after: { requested: 5000 } });
    });

    it('refuses an acting-as session: no code spent, no audit, no job (Hassan)', async () => {
      await boot();
      await seeded(code);
      studio.on(code);
      photosOf(code, 3);
      const session = sessionHeaders(code, ROOT, 15);
      const proofs = new Map(fakes.stepUpProofs);
      // The session as Login as Seller would present it: the reserved marker on the actor. No
      // session carries it yet (SEL-08), so the authenticator adds it; today the actor guard
      // refuses any actor identity did not mint, so the request never reaches the use case.
      const authenticator = app.get<Authenticator>(AUTHENTICATOR);
      const real = authenticator.authenticate.bind(authenticator);
      const spy = jest.spyOn(authenticator, 'authenticate').mockImplementation(async (m, c) => {
        const result = await real(m, c);
        return result.ok
          ? ok({ ...result.value, actingAs: { sellerId: '01990000-0000-7000-8000-0000000000aa' } })
          : result;
      });
      try {
        const refused = await post(code, session, { expectedVersion: 1 });
        expect(refused.status).toBe(401);
        expect(refused.body).toMatchObject({ code: 'session.invalid' });
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
      // The use case refuses the marker again, for when SEL-08 mints it: before any read or write.
      const own = testCallContext(
        marketOf(code),
        testAuthenticatedActor(marketOf(code), {
          population: 'admin',
          accountId: ROOT,
          sessionId: id<'Session'>(sessionId(15)),
          sellerId: null,
        }),
        'acts-0002',
      );
      const actingAs = Object.assign(
        Object.create(Object.getPrototypeOf(own) as object) as object,
        own,
        { actor: { ...own.actor, actingAs: { sellerId: '01990000-0000-7000-8000-0000000000aa' } } },
      ) as typeof own;
      const direct = await startPhotoStudioReprocess({} as never, actingAs, { expectedVersion: 1 });
      expect(direct).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(fakes.stepUpProofs).toEqual(proofs);
      expect(studio.jobs).toEqual([]);
      expect(audits.filter((a) => a.action.startsWith('catalog.'))).toEqual([]);
    });
  });
});
