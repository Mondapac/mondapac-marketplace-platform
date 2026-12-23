import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ListOwnPushDevices } from '../src/modules/notifications/application/use-cases/list-own-push-devices.use-case';
import { TurnOffPushDevice } from '../src/modules/notifications/application/use-cases/turn-off-push-device.use-case';
import { TurnOnPushDevice } from '../src/modules/notifications/application/use-cases/turn-on-push-device.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller's phone notification routes over HTTP: the real guards and controller; the use cases
// are stubs, so this proves the session, the seller population, CSRF and the panel origin on the
// writes, what reaches each use case, the status of each refusal and `no-store`. The use cases have
// their own spec.

const START = Temporal.Instant.from('2026-12-23T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const DEVICE_ID = id(0xde01);
const DEVICE = {
  id: DEVICE_ID,
  device: 'chrome.android',
  createdAt: START.toString(),
  renewedAt: START.toString(),
  lastSentAt: null,
  current: true,
};
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/secret-device-address';
const BODY = { endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } };
const PATH = '/notifications/seller/push';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('seller phone notifications over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string }[];
  let session: { cookie: string; 'x-csrf-token': string };
  const marketId = code as AccountState['marketId'];
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string; population?: string } }, input: unknown) => {
      calls.push({ name, input, actor: context.actor.population ?? context.actor.kind });
      return Promise.resolve(next);
    },
  });
  const http = () => request(app.getHttpServer());
  const headers = () => ({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session });

  beforeAll(async () => {
    fakes.reset();
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(ListOwnPushDevices)
          .useValue(stub('list'))
          .overrideProvider(TurnOnPushDevice)
          .useValue(stub('on'))
          .overrideProvider(TurnOffPushDevice)
          .useValue(stub('off')),
    }));
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'push-seed-0001'), {});
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'seller',
      email: { typed: 'seller@example.com', normalized: 'seller@example.com' },
      displayName: 'seller',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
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
      accountId: ACCOUNT,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
    const issued = tokens.issue();
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ACCOUNT,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    session = {
      cookie: `__Host-session-seller-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  });
  beforeEach(() => {
    calls = [];
  });
  afterAll(() => app.close());

  it('answers the public key and the own devices', async () => {
    const own = { publicKey: 'BPublic', limit: 10, devices: [DEVICE] };
    next = ok(own);
    const answer = await http().get(PATH).set(headers());
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual(own);
    expect(calls).toEqual([{ name: 'list', input: {}, actor: 'seller' }]);
  });

  it('turns this browser on with the coarse device of the request', async () => {
    next = ok(DEVICE);
    const answer = await http()
      .post(`${PATH}/devices`)
      .set({ ...headers(), 'user-agent': ANDROID })
      .send(BODY);
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual(DEVICE);
    expect(calls).toEqual([
      { name: 'on', input: { ...BODY, device: 'chrome.android' }, actor: 'seller' },
    ]);
  });

  it('turns a device off', async () => {
    next = ok({ code: 'turned-off' });
    const answer = await http().delete(`${PATH}/devices/${DEVICE_ID}`).set(headers());
    expect(answer.status).toBe(204);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ name: 'off', input: { deviceId: DEVICE_ID }, actor: 'seller' }]);
  });

  it('refuses a write without the CSRF token or from outside the panel', async () => {
    const { cookie } = session;
    const inside = { 'x-market-id': code, ...panelHeaders(code, 'seller') };
    const attempts = [
      { ...inside, cookie },
      { 'x-market-id': code, ...session },
    ];
    for (const attempt of attempts) {
      expect((await http().post(`${PATH}/devices`).set(attempt).send(BODY)).status).toBe(403);
      expect((await http().delete(`${PATH}/devices/${DEVICE_ID}`).set(attempt)).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('refuses a body with an unknown field or that is no JSON object', async () => {
    const extra = await http()
      .post(`${PATH}/devices`)
      .set(headers())
      .send({ ...BODY, sellerId: SELLER });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
    });
    const text = await http()
      .post(`${PATH}/devices`)
      .set({ ...headers(), 'content-type': 'text/plain' })
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it.each([
    [{ code: 'access.unauthenticated' }, 401],
    [{ code: 'access.denied' }, 403],
    [{ code: 'notifications.push-device-not-found' }, 404],
    [{ code: 'notifications.push-device-limit' }, 409],
    [{ code: 'notifications.push-unavailable' }, 503],
  ])('answers %j as %i', async (error, status) => {
    next = err(error);
    const answer = await http().post(`${PATH}/devices`).set(headers()).send(BODY);
    expect(answer.status).toBe(status);
    expect((answer.body as { code: string }).code).toBe(error.code);
    expect(JSON.stringify(answer.body)).not.toContain('secret-device-address');
  });

  it('names the wrong field of an address of no push service', async () => {
    const fields = [{ path: 'endpoint', code: 'push-service-unknown' }];
    next = err({ code: 'validation.failed', fields });
    const answer = await http().post(`${PATH}/devices`).set(headers()).send(BODY);
    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ code: 'validation.failed', details: { fields } });
  });
});
