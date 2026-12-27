import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CreateOwnRegistration } from '../src/modules/tax/application/use-cases/create-own-registration.use-case';
import { DiscardOwnRegistration } from '../src/modules/tax/application/use-cases/discard-own-registration.use-case';
import { ListOwnRegistrations } from '../src/modules/tax/application/use-cases/list-own-registrations.use-case';
import { RecordOwnRegistration } from '../src/modules/tax/application/use-cases/record-own-registration.use-case';
import { WithdrawOwnRegistration } from '../src/modules/tax/application/use-cases/withdraw-own-registration.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of Mondapac's own tax registration (admin) over HTTP: the real guards and controller; the use
// cases are stubs, so this proves the session, the panel population, CSRF, the closed bodies, the answer
// shape and the status of each refusal. The use cases have a database spec.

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

describe.each(TEST_MARKETS)('own registration of Mondapac over HTTP in market %s', (code) => {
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
          .overrideProvider(CreateOwnRegistration)
          .useValue(stub('create'))
          .overrideProvider(DiscardOwnRegistration)
          .useValue(stub('discard'))
          .overrideProvider(ListOwnRegistrations)
          .useValue(stub('list'))
          .overrideProvider(RecordOwnRegistration)
          .useValue(stub('record'))
          .overrideProvider(WithdrawOwnRegistration)
          .useValue(stub('withdraw')),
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
    method: 'get' | 'post',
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
  const BASE = '/tax/admin/own-registrations';
  const PERIOD = id<'TaxOwnRegistration'>(0xd001);
  const REASON = 'The registration was confirmed today.';
  const period = {
    id: PERIOD,
    version: 1,
    status: 'draft',
    registered: true,
    startsOn: Temporal.PlainDate.from('2026-10-12'),
    replacesId: null,
    ordersAffected: 4,
    subject: `${PERIOD}:1`,
    blockedBy: null,
    prepared: { at: START, by: 'Sara', reason: null },
    recorded: null,
    ended: null,
  };
  const draftBody = { registered: true, startsOn: '2026-10-12', replacesId: null };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({ id: PERIOD, version: 1 });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers the status now with every period', async () => {
    await boot();
    next = ok({
      today: Temporal.PlainDate.from('2026-10-14'),
      timeZone: 'Etc/UTC',
      status: 'unknown',
      inForceId: null,
      draft: period,
      periods: [],
      history: [],
    });
    const read = await call('get', 'admin', BASE, admin());
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      today: '2026-10-14',
      timeZone: 'Etc/UTC',
      status: 'unknown',
      inForceId: null,
      draft: {
        ...period,
        startsOn: '2026-10-12',
        prepared: { ...period.prepared, at: START.toString() },
      },
      periods: [],
      history: [],
    });
    expect(calls).toEqual([{ name: 'list', input: {} }]);
  });

  it('lets an admin prepare, discard, record and withdraw a period', async () => {
    await boot();
    const session = admin();
    const at = `${BASE}/${PERIOD}`;
    const send = async (path: string, payload: object, status: number) => {
      const sent = await call('post', 'admin', path, session, payload);
      expect(sent.status).toBe(status);
      expect(sent.headers['cache-control']).toBe('no-store');
      expect(sent.body).toEqual({ id: PERIOD, version: 1 });
    };
    await send(BASE, draftBody, 201);
    await send(`${at}/discard`, { version: 1 }, 200);
    await send(`${at}/record`, { version: 1, reason: REASON }, 200);
    await send(`${at}/withdraw`, { version: 2, reason: REASON }, 200);
    const periodId = PERIOD;
    expect(calls).toEqual([
      { name: 'create', input: { body: draftBody } },
      { name: 'discard', input: { periodId, version: 1 } },
      { name: 'record', input: { periodId, version: 1, reason: REASON } },
      { name: 'withdraw', input: { periodId, version: 2, reason: REASON } },
    ]);
  });

  it('refuses a write without CSRF and with a stray field', async () => {
    await boot();
    const session = admin();
    for (const path of [
      BASE,
      ...['discard', 'record', 'withdraw'].map((a) => `${BASE}/${PERIOD}/${a}`),
    ]) {
      expect((await call('post', 'admin', path, { cookie: session.cookie }, {})).status).toBe(403);
      const extra = await call('post', 'admin', path, session, { open: true });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'open', code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
  });

  it('names the action a code is for, and gives every refusal its status', async () => {
    await boot();
    const session = admin();
    const path = `${BASE}/${PERIOD}/withdraw`;
    next = err({ code: 'second-factor.required', actionKey: 'tax.own-registration.withdraw' });
    expect((await call('post', 'admin', path, session, {})).body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'tax.own-registration.withdraw' },
    });
    for (const [refused, status] of [
      ['tax.own-registration-not-found', 404],
      ['tax.own-registration-state', 409],
      ['tax.own-registration-prepared', 409],
      ['tax.second-admin-required', 409],
      ['tax.second-admin-no-step', 409],
      ['conflict.stale', 409],
      ['tax.unavailable', 503],
    ] as const) {
      next = err({ code: refused });
      const sent = await call('post', 'admin', path, session, {});
      expect([refused, sent.status]).toEqual([refused, status]);
    }
  });
});
