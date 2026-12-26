import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ConfirmCustomerPushDevice } from '../src/modules/notifications/application/use-cases/confirm-customer-push-device.use-case';
import { ListOwnCustomerPushDevices } from '../src/modules/notifications/application/use-cases/list-own-customer-push-devices.use-case';
import { StopOwnCustomerPush } from '../src/modules/notifications/application/use-cases/stop-own-customer-push.use-case';
import { TurnOffCustomerPushDevice } from '../src/modules/notifications/application/use-cases/turn-off-customer-push-device.use-case';
import { TurnOnCustomerPushDevice } from '../src/modules/notifications/application/use-cases/turn-on-customer-push-device.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The buyer's marketing notification routes over HTTP: the real guards and controller; the use cases
// are stubs, so this proves the session, the customer population, CSRF on the writes, what reaches
// each use case, the status of each refusal and `no-store`. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xc001);
const SELLER_ACCOUNT = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const PATH = '/notifications/me/push';
const DEVICE_ID = '01990000-0000-7000-8000-00000000de01';
const DEVICE = {
  id: DEVICE_ID,
  device: 'chrome.android',
  createdAt: START.toString(),
  renewedAt: START.toString(),
  current: true,
};
const BROWSER = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/secret-device-address',
  keys: { p256dh: 'p', auth: 'a' },
};
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

describe.each(TEST_MARKETS)('buyer push notifications over HTTP in market %s', (code) => {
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
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ListOwnCustomerPushDevices)
          .useValue(stub('list'))
          .overrideProvider(TurnOnCustomerPushDevice)
          .useValue(stub('on'))
          .overrideProvider(ConfirmCustomerPushDevice)
          .useValue(stub('confirm'))
          .overrideProvider(TurnOffCustomerPushDevice)
          .useValue(stub('off'))
          .overrideProvider(StopOwnCustomerPush)
          .useValue(stub('stop')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'notice-seed-0001'), {});
    for (const [accountId, population, label] of [
      [BUYER, 'customer', 'buyer'],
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

  function sessionOf(population: 'seller' | 'customer', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? SELLER_ACCOUNT : BUYER,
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

  const headers = (session: Record<string, string>) => ({
    'x-market-id': code,
    'user-agent': ANDROID,
    ...session,
  });
  const post = (path: string, session: Record<string, string>, body: object) =>
    http().post(`${PATH}${path}`).set(headers(session)).send(body);

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    await boot();
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lists, turns on, confirms and turns off for the signed-in buyer', async () => {
    const session = sessionOf('customer', 1);
    const own = {
      ...{ publicKey: 'BPublic', limit: 10, granted: true, devices: [DEVICE] },
      marketing: {
        perWindow: 2,
        windowDays: 7,
        timeZone: 'Etc/UTC',
        quiet: { from: '20:00', until: '09:00' },
      },
    };
    next = ok(own);
    const list = await http().get(PATH).set(headers(session));
    expect(list.status).toBe(200);
    expect(list.body).toEqual(own);

    next = ok(DEVICE);
    const on = await post('/devices', session, { ...BROWSER, wording: 'phone-1' });
    const confirmed = await post('/devices/confirm', session, BROWSER);
    for (const answer of [on, confirmed]) {
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual(DEVICE);
    }
    next = ok({ code: 'turned-off' });
    const off = await http().delete(`${PATH}/devices/${DEVICE_ID}`).set(headers(session));
    expect(off.status).toBe(204);
    const stopped = await http().delete(PATH).set(headers(session));
    expect(stopped.status).toBe(204);
    for (const answer of [list, on, confirmed, off, stopped]) {
      expect(answer.headers['cache-control']).toBe('no-store');
    }
    const device = 'chrome.android';
    expect(calls).toEqual([
      { name: 'list', input: {}, actor: 'customer' },
      { name: 'on', input: { ...BROWSER, wording: 'phone-1', device }, actor: 'customer' },
      { name: 'confirm', input: { ...BROWSER, device }, actor: 'customer' },
      { name: 'off', input: { deviceId: DEVICE_ID }, actor: 'customer' },
      { name: 'stop', input: {}, actor: 'customer' },
    ]);
  });

  it('refuses a write without the CSRF token', async () => {
    const { cookie } = sessionOf('customer', 1);
    expect((await post('/devices', { cookie }, BROWSER)).status).toBe(403);
    expect((await post('/devices/confirm', { cookie }, BROWSER)).status).toBe(403);
    const off = await http().delete(`${PATH}/devices/${DEVICE_ID}`).set(headers({ cookie }));
    expect(off.status).toBe(403);
    expect((await http().delete(PATH).set(headers({ cookie }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('reads no seller session', async () => {
    next = err({ code: 'access.unauthenticated' });
    const { cookie } = sessionOf('seller', 2);
    expect((await http().get(PATH).set(headers({ cookie }))).status).toBe(401);
    expect(calls).toEqual([{ name: 'list', input: {}, actor: 'anonymous' }]);
  });

  it('refuses an unknown field: a confirm names no words, no body names an account', async () => {
    const session = sessionOf('customer', 1);
    const worded = await post('/devices/confirm', session, { ...BROWSER, wording: 'phone-1' });
    const named = await post('/devices', session, { ...BROWSER, accountId: BUYER });
    for (const [answer, path] of [
      [worded, 'wording'],
      [named, 'accountId'],
    ] as const) {
      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path, code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
  });

  it('answers each refusal with its status and never the address', async () => {
    const session = sessionOf('customer', 1);
    for (const [error, status] of [
      [{ code: 'access.denied' }, 403],
      [{ code: 'notifications.push-device-not-found' }, 404],
      [{ code: 'notifications.push-device-limit' }, 409],
      [{ code: 'notifications.push-unavailable' }, 503],
      [{ code: 'validation.failed', fields: [{ path: 'wording', code: 'one-of' }] }, 400],
    ] as const) {
      next = err(error);
      const answer = await post('/devices', session, BROWSER);
      expect(answer.status).toBe(status);
      expect((answer.body as { code: string }).code).toBe(error.code);
      expect(JSON.stringify(answer.body)).not.toContain('secret-device-address');
    }
  });
});
