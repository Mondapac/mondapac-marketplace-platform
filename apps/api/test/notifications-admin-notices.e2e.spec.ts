import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CountOwnUnreadNotices } from '../src/modules/notifications/application/use-cases/count-own-unread-notices.use-case';
import { ListOwnNotices } from '../src/modules/notifications/application/use-cases/list-own-notices.use-case';
import { MarkOwnNoticesRead } from '../src/modules/notifications/application/use-cases/mark-own-notices-read.use-case';
import { ViewPushDelivery } from '../src/modules/notifications/application/use-cases/view-push-delivery.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin's in-app notice routes over HTTP (package 3): the real guards and controller; the use
// cases are stubs, so this proves the session, the admin population, CSRF and the panel origin on
// the POSTs, what reaches each use case, the status of each refusal and `no-store`. The use cases
// have their own spec.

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
const PATH = '/notifications/admin/notices';
const NOTICE_ID = '01990000-0000-7000-8000-00000000c0de';
const NOTICE = {
  id: NOTICE_ID,
  kind: 'admin.seller-file-submitted',
  params: { sellerId: '01990000-0000-7000-8000-00000000b020', fileKind: 'onboarding' },
  createdAt: '2026-10-17T10:00:00Z',
  read: false,
};

describe.each(TEST_MARKETS)('admin notices over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string; population?: string } }, input: unknown) => {
      calls.push({ name, input, actor: context.actor.population ?? context.actor.kind });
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
          .overrideProvider(ListOwnNotices)
          .useValue(stub('list'))
          .overrideProvider(CountOwnUnreadNotices)
          .useValue(stub('count'))
          .overrideProvider(MarkOwnNoticesRead)
          .useValue(stub('mark'))
          .overrideProvider(ViewPushDelivery)
          .useValue(stub('push-delivery')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'notice-seed-0001'), {});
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
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 1,
      createdAt: START,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: SELLER_ACCOUNT,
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

  const get = (path: string, population: 'seller' | 'admin', headers: Record<string, string>) =>
    http()
      .get(`${PATH}${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
  const post = (path: string, population: 'seller' | 'admin', headers: Record<string, string>) =>
    http()
      .post(`${PATH}${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lists, pages and counts for the signed-in admin', async () => {
    await boot();
    const session = sessionOf('admin', 1);

    next = ok({ items: [NOTICE], next: null });
    const page = await get('', 'admin', session);
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toEqual({ items: [NOTICE], next: null });
    expect((await get(`?before=${NOTICE_ID}&show=read`, 'admin', session)).status).toBe(200);

    next = ok({ unread: 1, newest: NOTICE });
    const unread = await get('/unread-count', 'admin', session);
    expect(unread.status).toBe(200);
    expect(unread.headers['cache-control']).toBe('no-store');
    expect(unread.body).toEqual({ unread: 1, newest: NOTICE });

    expect(calls).toEqual([
      { name: 'list', input: {}, actor: 'admin' },
      { name: 'list', input: { before: NOTICE_ID, show: 'read' }, actor: 'admin' },
      { name: 'count', input: {}, actor: 'admin' },
    ]);
  });

  it("does not take a hidden tab's poll for activity, so the idle session still ends", async () => {
    await boot();
    const session = sessionOf('admin', 1);
    const lastSeen = () => fakes.sessions.get(id<'Session'>(0xf101))!.session.lastSeenAt.toString();
    const background = { ...session, 'x-background-poll': '1' };
    next = ok({ unread: 0, newest: null });

    clock.advance(Temporal.Duration.from({ minutes: 30 }));
    expect((await get('/unread-count', 'admin', background)).status).toBe(200);
    expect((await get('?show=unread', 'admin', background)).status).toBe(200);
    expect(lastSeen()).toBe(START.toString());

    // The header is believed only on those two reads: other work always counts.
    expect((await post('/read-all', 'admin', background)).status).toBe(200);
    expect(lastSeen()).toBe(clock.now().toString());

    // Polls alone never carry the session past its idle timeout.
    for (const minutes of [20, 20, 19]) {
      clock.advance(Temporal.Duration.from({ minutes }));
      expect((await get('/unread-count', 'admin', background)).status).toBe(200);
    }
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const gone = await get('/unread-count', 'admin', background);
    expect(gone.status).toBe(401);
    expect((gone.body as { code: string }).code).toBe('session.invalid');
  });

  it('answers how phone notifications go to a signed-in admin only', async () => {
    await boot();
    const read = (population: 'seller' | 'admin', headers: Record<string, string>) =>
      http()
        .get('/notifications/admin/push-delivery')
        .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    const answer = { ready: true, hours: 24, services: [] };
    next = ok(answer);
    const read1 = await read('admin', sessionOf('admin', 1));
    expect(read1.status).toBe(200);
    expect(read1.headers['cache-control']).toBe('no-store');
    expect(read1.body).toEqual(answer);
    // A seller's session is not read on an admin route: the call is anonymous.
    await read('seller', sessionOf('seller', 2));
    expect(calls).toEqual([
      { name: 'push-delivery', input: {}, actor: 'admin' },
      { name: 'push-delivery', input: {}, actor: 'anonymous' },
    ]);

    next = err({ code: 'access.denied' });
    expect((await read('admin', sessionOf('admin', 3))).status).toBe(403);
  });

  it('marks one or all read with the CSRF token', async () => {
    await boot();
    const session = sessionOf('admin', 1);
    next = ok({ marked: 1 });

    const one = await post(`/${NOTICE_ID}/read`, 'admin', session);
    expect(one.status).toBe(200);
    expect(one.headers['cache-control']).toBe('no-store');
    expect(one.body).toEqual({ marked: 1 });
    expect((await post('/read-all', 'admin', session)).status).toBe(200);
    expect(calls).toEqual([
      { name: 'mark', input: { target: { id: NOTICE_ID } }, actor: 'admin' },
      { name: 'mark', input: { target: { all: true } }, actor: 'admin' },
    ]);
  });

  it('refuses a POST without CSRF or from outside the admin panel', async () => {
    await boot();
    const session = sessionOf('admin', 1);

    expect((await post('/read-all', 'admin', { cookie: session.cookie })).status).toBe(403);
    const foreign = await http()
      .post(`${PATH}/read-all`)
      .set({ 'x-market-id': code, ...session });
    expect(foreign.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses without a session, and with a seller session', async () => {
    await boot();
    // No session reaches the use case as the anonymous actor, which its own-resources rule refuses.
    next = err({ code: 'access.unauthenticated' });
    expect((await get('/unread-count', 'admin', {})).status).toBe(401);
    calls = [];
    // A seller session is not read on an admin route: the call is anonymous, so refused.
    const seller = sessionOf('seller', 2);
    const asSeller = await get('/unread-count', 'admin', { cookie: seller.cookie });
    expect(asSeller.status).toBe(401);
    expect(calls).toEqual([{ name: 'count', input: {}, actor: 'anonymous' }]);
  });

  it('maps not found, invalid and denied', async () => {
    await boot();
    const session = sessionOf('admin', 1);

    next = err({ code: 'notifications.notice-not-found' });
    const missing = await post(`/${NOTICE_ID}/read`, 'admin', session);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ statusCode: 404, code: 'notifications.notice-not-found' });
    next = err({ code: 'validation.failed', fields: [{ path: 'id', code: 'format' }] });
    const invalid = await post('/nope/read', 'admin', session);
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ details: { fields: [{ path: 'id' }] } });
    next = err({ code: 'access.denied' });
    expect((await get('', 'admin', session)).status).toBe(403);
  });
});
