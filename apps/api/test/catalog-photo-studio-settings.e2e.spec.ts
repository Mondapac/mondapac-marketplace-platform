import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import {
  PHOTO_STUDIO_REPOSITORY,
  type PhotoStudioRepository,
  type StudioSettingsRecord,
} from '../src/modules/catalog/application/ports/photo-studio.repository';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The Market's photo studio settings (photo studio phase 3a) over HTTP, with the real guards,
// controller, gate and use cases on both Market fixtures. Identity's ports and the studio settings
// are in-memory fakes (the SQL is test/db/catalog-photo-studio.db-spec.ts).

const START = Temporal.Instant.from('2026-12-10T03:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const STEP_UP = 'catalog.photo-studio.change';
const PATH = '/catalog/admin/photo-studio/settings';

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

/** The settings versions of each Market, in memory. */
class InMemoryStudioSettings implements PhotoStudioRepository {
  readonly versions = new Map<string, StudioSettingsRecord[]>();
  currentSettings: PhotoStudioRepository['currentSettings'] = (market) =>
    Promise.resolve(this.versions.get(market.marketId)?.at(-1)?.settings ?? null);
  currentSettingsRecord: PhotoStudioRepository['currentSettingsRecord'] = (market) =>
    Promise.resolve(this.versions.get(market.marketId)?.at(-1) ?? null);
  appendSettings: PhotoStudioRepository['appendSettings'] = (market, settings, at, by) => {
    const list = this.versions.get(market.marketId) ?? [];
    list.push({ settings, createdAt: at, createdBy: by });
    this.versions.set(market.marketId, list);
    return Promise.resolve(true);
  };
  cutoutRunsSince: PhotoStudioRepository['cutoutRunsSince'] = () => Promise.resolve(3);
  addMaster: PhotoStudioRepository['addMaster'] = () => Promise.reject(new Error('not used'));
  enqueue: PhotoStudioRepository['enqueue'] = () => Promise.reject(new Error('not used'));
  sellerCutoutsInMonth: PhotoStudioRepository['sellerCutoutsInMonth'] = () =>
    Promise.reject(new Error('not used'));
  cutoutCounted: PhotoStudioRepository['cutoutCounted'] = () =>
    Promise.reject(new Error('not used'));
  cutoutRequestsSince: PhotoStudioRepository['cutoutRequestsSince'] = () =>
    Promise.reject(new Error('not used'));
  reprocessCandidates: PhotoStudioRepository['reprocessCandidates'] = () =>
    Promise.reject(new Error('not used'));
  countReprocessCandidates: PhotoStudioRepository['countReprocessCandidates'] = () =>
    Promise.reject(new Error('not used'));
  enqueueMany: PhotoStudioRepository['enqueueMany'] = () => Promise.reject(new Error('not used'));
}

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('photo studio settings over HTTP (integration, photo studio 3a)', () => {
  let app: NestExpressApplication;
  let studio: InMemoryStudioSettings;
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
  const put = (code: string, headers: Record<string, string> | null, body: unknown) => {
    const call = http().put(PATH).set(headersOf(code));
    if (headers === null) return call.send(body as object);
    return call.set(headers).send(body as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    studio = new InMemoryStudioSettings();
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
    expect(document.paths[PATH]).toHaveProperty('put');
    for (const schema of [
      'PhotoStudioSettingsDto',
      'PhotoStudioSettingsRequest',
      'PhotoStudioSettingsChangedDto',
    ]) {
      expect(document.components.schemas).toHaveProperty([schema]);
    }
  });

  const LOOK = {
    enabled: true,
    backgroundHex: '#F7F7F7',
    fillPercent: 80,
    shadowStrength: 25,
    retouchStrength: 50,
    invisibleMark: true,
  };

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('the page key reads the settings (defaults off); a Viewer and a visitor cannot', async () => {
      await boot();
      await seeded(code);
      const read = await get(code, sessionHeaders(code, ROOT, 1));
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toEqual({
        enabled: false,
        backgroundHex: '#FFFFFF',
        fillPercent: 85,
        shadowStrength: 40,
        retouchStrength: 50,
        invisibleMark: true,
        cutoutMode: 'off',
        version: 0,
        changedAt: null,
      });
      expect((await get(code, sessionHeaders(code, VIEWER, 2))).status).toBe(403);
      expect((await get(code, null)).status).toBe(401);
    });

    it('changes with a fresh two-step proof, audits it, and switches off without one', async () => {
      await boot();
      await seeded(code);
      const on = await put(code, sessionHeaders(code, ROOT, 3), { ...LOOK, expectedVersion: 0 });
      expect(on.status).toBe(200);
      expect(on.headers['cache-control']).toBe('no-store');
      expect(on.body).toEqual({
        ...LOOK,
        cutoutMode: 'off',
        version: 1,
        changedAt: START.toString(),
        changed: true,
      });
      const changes = audits.filter((a) => a.action.startsWith('catalog.'));
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        action: 'catalog.photo-studio.settings-changed',
        targetId: 'market',
        before: { version: 0, enabled: false, backgroundRgb: 0xffffff },
        after: { version: 1, enabled: true, backgroundRgb: 0xf7f7f7, stepUpVerifiedAt: START },
      });

      const off = await put(code, sessionHeaders(code, ROOT, 4, { proved: false }), {
        ...LOOK,
        enabled: false,
        expectedVersion: 1,
      });
      expect(off.status).toBe(200);
      expect(off.body).toMatchObject({ enabled: false, version: 2, changed: true });
    });

    it('refuses a change without a proof, a stale version, a bad body, a Viewer and a visitor', async () => {
      await boot();
      await seeded(code);
      const body = { ...LOOK, expectedVersion: 0 };
      const unproved = await put(code, sessionHeaders(code, ROOT, 5, { proved: false }), body);
      expect(unproved.status).toBe(403);
      expect(unproved.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
      const stale = await put(code, sessionHeaders(code, ROOT, 6), { ...body, expectedVersion: 4 });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'conflict.stale' });
      const bad = await put(code, sessionHeaders(code, ROOT, 7), { ...body, fillPercent: 40 });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'fillPercent', code: 'range' }] },
      });
      const extra = await put(code, sessionHeaders(code, ROOT, 8), { ...body, mode: 'off' });
      expect(extra.status).toBe(400);
      const viewer = await put(code, sessionHeaders(code, VIEWER, 9), body);
      expect(viewer.status).toBe(403);
      expect(viewer.body).toMatchObject({ code: 'access.denied' });
      expect((await put(code, null, body)).status).toBe(401);
      expect(studio.versions.size).toBe(0);
      expect(audits.filter((a) => a.action.startsWith('catalog.'))).toEqual([]);
    });
  });
});
