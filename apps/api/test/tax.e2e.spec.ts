import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CancelRateVersion } from '../src/modules/tax/application/use-cases/cancel-rate-version.use-case';
import { CreateRateVersion } from '../src/modules/tax/application/use-cases/create-rate-version.use-case';
import { DiscardRateVersion } from '../src/modules/tax/application/use-cases/discard-rate-version.use-case';
import { ListRateVersions } from '../src/modules/tax/application/use-cases/list-rate-versions.use-case';
import { ScheduleRateVersion } from '../src/modules/tax/application/use-cases/schedule-rate-version.use-case';
import { TryAmount } from '../src/modules/tax/application/use-cases/try-amount.use-case';
import { UpdateRateVersion } from '../src/modules/tax/application/use-cases/update-rate-version.use-case';
import { TAX_STATUS } from '../src/modules/tax/presentation/http-answers';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import {
  panelHeaders,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from './support/test-config';

// The rate version routes (admin) over HTTP: the real guards and controllers; the use cases are
// stubs, so this proves the session, the panel population, CSRF, the closed bodies, the status of
// each refusal, the answer shape and `no-store`. The use cases have their own spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the tax routes to its exact status', () => {
  expect(TAX_STATUS).toEqual({
    'validation.failed': 400,
    'tax.rate-version-not-found': 404,
    'conflict.stale': 409,
    'tax.rate-version-state': 409,
    'tax.rate-version-started': 409,
    'tax.rate-version-start-passed': 409,
    'tax.rate-version-start-taken': 409,
    'tax.rate-version-too-many-drafts': 409,
    'tax.second-admin-required': 409,
    'tax.second-admin-waiting': 409,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'tax.unavailable': 503,
    'tax.adviser-answer-not-found': 404,
    'tax.adviser-letter-not-found': 404,
    'tax.adviser-answer-state': 409,
    'tax.adviser-answer-prepared': 409,
    'tax.own-registration-not-found': 404,
    'tax.own-registration-state': 409,
    'tax.own-registration-prepared': 409,
    'tax.second-admin-no-step': 409,
    'file.unsupported-type': 415,
    'file.too-large': 413,
    'file.too-many-pixels': 422,
    'file.unreadable': 422,
    'file.password-protected': 422,
    'file.infected': 422,
    'file.busy': 503,
    'file.scan-unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('rate versions over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (_c: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ListRateVersions)
          .useValue(stub('list'))
          .overrideProvider(CreateRateVersion)
          .useValue(stub('create'))
          .overrideProvider(UpdateRateVersion)
          .useValue(stub('update'))
          .overrideProvider(DiscardRateVersion)
          .useValue(stub('discard'))
          .overrideProvider(ScheduleRateVersion)
          .useValue(stub('schedule'))
          .overrideProvider(CancelRateVersion)
          .useValue(stub('cancel'))
          .overrideProvider(TryAmount)
          .useValue(stub('try')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'cp-seed-0001'), {});
    const ownerRole = [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!.id;
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 3,
      createdAt: START,
    });
    for (const [accountId, population, label] of [
      [OWNER, 'seller', 'owner'],
      [ADMIN, 'admin', 'admin'],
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
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe001),
      marketId,
      accountId: OWNER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }

  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? OWNER : ADMIN,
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
  const admin = () => sessionOf('admin', 2);

  const call = (
    method: 'get' | 'post' | 'put',
    population: 'seller' | 'admin',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };
  const BASE = '/tax/admin/rate-versions';
  const VERSION_ID = id<'TaxStrategy'>(0xd001);
  const config = markets.get(marketId);
  const categories = config.catalog!.taxCategories.map(({ code, labelKey }) => ({
    code,
    labelKey,
  }));
  const rates = {
    categoryRatesBps: Object.fromEntries(categories.map((category) => [category.code, 1200])),
    deliveryRateBps: 1200,
    commissionRateBps: 1100,
    defaultRateBps: 1250,
  };
  const startsAt = Temporal.PlainDate.from('2027-07-01')
    .toZonedDateTime(config.timezone)
    .toInstant();
  const decision = { at: START, by: 'Sara', reason: 'Agreed with the tax adviser.' };
  const version = {
    id: VERSION_ID,
    version: 2,
    name: 'GST from July',
    state: 'scheduled',
    startsAt,
    startsNow: false,
    takenOver: false,
    rates,
    follows: { versionId: null },
    subject: `${VERSION_ID}:2`,
    createdAt: START,
    updatedAt: START,
    updatedBy: 'Sara',
    blockedBy: null,
    scheduled: decision,
    cancelled: null,
  };
  const listing = {
    now: START,
    timeZone: config.timezone,
    currency: config.defaultCurrency,
    pricesIncludeTax: config.pricesIncludeTax,
    usualCommissionBps: 1500,
    categories,
    builtIn: rates,
    inForceId: null,
    versions: [
      version,
      {
        ...version,
        ...{ startsAt: null, scheduled: null, blockedBy: 'tax.second-admin-required' },
      },
    ],
  };
  const versionJson = {
    ...version,
    startsAt: startsAt.toString(),
    startsOn: '2027-07-01',
    createdAt: START.toString(),
    updatedAt: START.toString(),
    scheduled: { ...decision, at: START.toString() },
  };
  const body = { name: 'GST from July', ...rates, startsOn: '2027-07-01' };
  const REASON = decision.reason;

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({ id: VERSION_ID, version: 1 });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers the rates and the versions, with the day of a start in the zone of the Market', async () => {
    await boot();
    next = ok(listing);
    const read = await call('get', 'admin', BASE, admin());
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      ...listing,
      now: START.toString(),
      versions: [
        versionJson,
        {
          ...versionJson,
          startsAt: null,
          startsOn: null,
          scheduled: null,
          blockedBy: 'tax.second-admin-required',
        },
      ],
    });
    expect(calls).toEqual([{ name: 'list', input: {} }]);
  });

  it('lets an admin prepare, change, discard, schedule and cancel a version, and try an amount', async () => {
    await boot();
    const session = admin();
    const at = `${BASE}/${VERSION_ID}`;
    const send = async (method: 'post' | 'put', path: string, payload: object, status: number) => {
      const answer = await call(method, 'admin', path, session, payload);
      expect(answer.status).toBe(status);
      expect(answer.headers['cache-control']).toBe('no-store');
      return answer.body as unknown;
    };
    expect(await send('post', BASE, body, 201)).toEqual({ id: VERSION_ID, version: 1 });
    await send('put', at, { version: 1, ...body }, 200);
    await send('post', `${at}/discard`, { version: 1 }, 200);
    await send('post', `${at}/schedule`, { version: 1, reason: REASON, followsId: null }, 200);
    await send('post', `${at}/cancel`, { version: 2, reason: REASON }, 200);
    const tried = { rateBps: 1000, tax: 100n, net: 1000n, gross: 1100n, commission: 150n };
    next = ok({ current: { versionId: null, ...tried }, chosen: null });
    const attempt = {
      amountMinor: '1100',
      categoryCode: null,
      sellerRegistered: true,
      commissionRateBps: 1500,
      versionId: null,
    };
    expect(await send('post', `${BASE}/try`, attempt, 200)).toEqual({
      current: {
        versionId: null,
        rateBps: 1000,
        taxMinor: '100',
        netMinor: '1000',
        grossMinor: '1100',
        commissionMinor: '150',
      },
      chosen: null,
    });
    const versionId = VERSION_ID;
    expect(calls).toEqual([
      { name: 'create', input: { body } },
      { name: 'update', input: { versionId, version: 1, body: { version: 1, ...body } } },
      { name: 'discard', input: { versionId, version: 1 } },
      { name: 'schedule', input: { versionId, version: 1, reason: REASON, followsId: null } },
      { name: 'cancel', input: { versionId, version: 2, reason: REASON } },
      { name: 'try', input: attempt },
    ]);
  });

  it('refuses a write without CSRF, with a stray field and not as JSON', async () => {
    await boot();
    const session = admin();
    const noCsrf = { cookie: session.cookie };
    for (const path of [BASE, ...['schedule', 'cancel', 'discard'].map((a) => `${BASE}/x/${a}`)]) {
      expect((await call('post', 'admin', path, noCsrf, {})).status).toBe(403);
      const extra = await call('post', 'admin', path, session, { active: true });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'active', code: 'unknown-field' }] },
      });
    }
    const text = await http()
      .post(BASE)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('maps a refusal to its status, with the fields or the action a code is needed for', async () => {
    await boot();
    const session = admin();
    const plan = () => call('post', 'admin', `${BASE}/${VERSION_ID}/schedule`, session, {});

    next = err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'length' }] });
    expect((await plan()).body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'reason', code: 'length' }] },
    });
    next = err({ code: 'second-factor.required', actionKey: 'tax.rate-version.schedule' });
    expect((await plan()).body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'tax.rate-version.schedule' },
    });
    for (const [refused, status] of [
      ['tax.rate-version-not-found', 404],
      ['tax.rate-version-start-taken', 409],
      ['conflict.stale', 409],
      ['tax.unavailable', 503],
      ['access.unavailable', 503],
      ['access.denied', 403],
    ] as const) {
      next = err({ code: refused });
      expect((await plan()).status).toBe(status);
    }
  });
});
