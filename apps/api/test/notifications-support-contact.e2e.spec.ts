import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { SetSupportContact } from '../src/modules/notifications/application/use-cases/set-support-contact.use-case';
import { ViewPublicSupportContact } from '../src/modules/notifications/application/use-cases/view-public-support-contact.use-case';
import { ViewSupportContactHistory } from '../src/modules/notifications/application/use-cases/view-support-contact-history.use-case';
import { ViewSupportContact } from '../src/modules/notifications/application/use-cases/view-support-contact.use-case';
import { NOTIFICATIONS_STATUS } from '../src/modules/notifications/presentation/http-answers';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The support contact routes over HTTP: the real guards and controller; the use cases are stubs,
// so this proves the session, the admin population, CSRF, the closed body, the status of each
// refusal, the answer shape and `no-store`. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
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
const PATH = '/notifications/admin/support-contact';
const LAST_CHANGED = {
  at: Temporal.Instant.from('2026-10-13T09:30:00Z'),
  byDisplayName: 'Sara K.',
  byKind: 'member',
} as const;
const LAST_CHANGED_BODY = {
  at: '2026-10-13T09:30:00Z',
  byDisplayName: 'Sara K.',
  byKind: 'member',
};

it('maps every refusal code of the notifications routes to its exact status', () => {
  expect(NOTIFICATIONS_STATUS).toEqual({
    'validation.failed': 400,
    'batch.too-large': 413,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'notifications.automatic-mail-not-found': 404,
    'notifications.conflict': 409,
    'notifications.mail-blocks-unavailable': 503,
    'notifications.mail-delivery-limit': 429,
    'notifications.mail-event-invalid': 403,
    'notifications.mail-event-unavailable': 503,
    'notifications.mail-text-default-changed': 409,
    'notifications.mail-text-editing-off': 409,
    'notifications.mail-text-limit': 429,
    'notifications.mail-text-no-draft': 409,
    'notifications.mail-text-not-a-small-fix': 409,
    'notifications.mail-text-not-editable': 409,
    'notifications.mail-text-not-found': 404,
    'notifications.mail-text-not-ready': 409,
    'notifications.mail-text-problems': 422,
    'notifications.mail-text-test-no-address': 409,
    'notifications.mail-text-translations-unknown': 503,
    'notifications.mail-text-unchanged': 409,
    'notifications.notice-not-found': 404,
    'notifications.support-unavailable': 503,
    'notifications.push-device-limit': 409,
    'notifications.push-device-not-found': 404,
    'notifications.push-unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('support contact over HTTP in market %s', (code) => {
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

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ViewSupportContact)
          .useValue(stub('view'))
          .overrideProvider(SetSupportContact)
          .useValue(stub('set'))
          .overrideProvider(ViewSupportContactHistory)
          .useValue(stub('history'))
          .overrideProvider(ViewPublicSupportContact)
          .useValue(stub('public')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'notif-seed-0001'), {});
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
    next = ok({ email: 'help@example.com', version: 2, lastChanged: LAST_CHANGED });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lets an admin read and set the address, passing the email to the use case', async () => {
    await boot();
    const session = sessionOf('admin', 2);

    const read = await call('get', 'admin', session);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      email: 'help@example.com',
      version: 2,
      lastChanged: LAST_CHANGED_BODY,
    });

    const set = await call('put', 'admin', session, {
      email: 'care@example.com',
      expectedVersion: 2,
    });
    expect(set.status).toBe(200);
    expect(set.headers['cache-control']).toBe('no-store');
    expect(set.body).toEqual({
      email: 'help@example.com',
      version: 2,
      lastChanged: LAST_CHANGED_BODY,
    });
    expect(calls).toEqual([
      { name: 'view', input: {} },
      { name: 'set', input: { email: 'care@example.com', expectedVersion: 2 } },
    ]);
  });

  it('lists the history for an admin and passes the paging, a seller is refused', async () => {
    await boot();
    next = ok({
      items: [
        {
          id: 'row-1',
          at: LAST_CHANGED.at,
          byDisplayName: null,
          byKind: 'system',
          fields: ['email'],
        },
      ],
      next: null,
    });
    const session = sessionOf('admin', 2);
    const read = await http()
      .get(`${PATH}/history?limit=5&after=abc`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session });
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      items: [
        {
          id: 'row-1',
          at: '2026-10-13T09:30:00Z',
          byDisplayName: null,
          byKind: 'system',
          fields: ['email'],
        },
      ],
      next: null,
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
    expect(calls.at(-1)).toEqual({ name: 'history', input: { after: null, limit: undefined } });
  });

  it.each(['admin', 'seller'] as const)(
    'answers the public read with no session, from the %s panel',
    async (population) => {
      await boot();
      next = ok({ email: 'help@example.com' });
      const read = await http()
        .get('/notifications/support-contact')
        .set({ 'x-market-id': code, ...panelHeaders(code, population) });
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toEqual({ email: 'help@example.com' });
      expect(calls).toEqual([{ name: 'public', input: {} }]);
    },
  );

  it('reads no session on the public route: a valid admin session cookie changes nothing', async () => {
    await boot();
    next = ok({ email: 'help@example.com' });
    const read = await http()
      .get('/notifications/support-contact')
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        cookie: sessionOf('admin', 3).cookie,
      });
    expect(read.status).toBe(200);
    expect(read.headers['set-cookie']).toBeUndefined();
    expect(actorKinds).toEqual(['anonymous']);
  });

  it('refuses the public route without a Market header', async () => {
    await boot();
    const read = await http().get('/notifications/support-contact');
    expect(read.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a set without CSRF, with a stray field and not as JSON', async () => {
    await boot();
    const session = sessionOf('admin', 2);

    expect(
      (await call('put', 'admin', { cookie: session.cookie }, { email: 'a@b.com' })).status,
    ).toBe(403);
    const extra = await call('put', 'admin', session, { email: 'a@b.com', name: 'x' });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'name', code: 'unknown-field' }] },
    });
    const text = await http()
      .put(PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('maps invalid, conflict and denied', async () => {
    await boot();
    const session = sessionOf('admin', 2);
    const put = () => call('put', 'admin', session, { email: 'a@b.com' });

    next = err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    const invalid = await put();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ details: { fields: [{ path: 'email' }] } });
    next = err({ code: 'notifications.conflict' });
    const conflict = await put();
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ statusCode: 409, code: 'notifications.conflict' });
    // The winning save: who and when, or null when the trail could not say.
    next = err({ code: 'notifications.conflict', lastChanged: LAST_CHANGED });
    const named = await put();
    expect(named.status).toBe(409);
    expect(named.body).toEqual({
      statusCode: 409,
      code: 'notifications.conflict',
      details: { lastChanged: LAST_CHANGED_BODY },
    });
    next = err({ code: 'notifications.conflict', lastChanged: null });
    expect((await put()).body).toMatchObject({ details: { lastChanged: null } });
    next = err({ code: 'access.denied' });
    expect((await put()).status).toBe(403);
  });
});
