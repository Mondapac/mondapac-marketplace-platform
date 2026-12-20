import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { PlatformFoodFactsConfirm } from '../src/modules/catalog/application/use-cases/platform-food-facts-confirm.use-case';
import { PlatformFoodVerification } from '../src/modules/catalog/application/use-cases/platform-food-verification.use-case';
import { FOOD_VERIFICATION_STATUS } from '../src/modules/catalog/presentation/food-verification.controller';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The "last verified" routes of food facts over HTTP (diet and allergen DA2 part 4), with the real
// guards and controller and the use cases stubbed (their rules are proved on PostgreSQL in
// test/db/catalog-food-verifications.db-spec.ts). Proved here on the admin routes (the seller
// routes share the adapter): the path id reaches the use case, CSRF and the closed JSON body of the
// confirmation, no-store, the status of each refusal and the OpenAPI statuses.

const START = Temporal.Instant.from('2026-12-20T05:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa101);
const PRODUCT = id<'Product'>(0xd201);
const HASH = `sha256:${'a'.repeat(64)}`;
const ROOT = `/catalog/admin/platform-products/${PRODUCT}/food-verification`;
const VIEW = { factsHash: HASH, verifiedAt: null, source: null, dueAt: null, due: true };
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the routes to its exact status', () => {
  expect(FOOD_VERIFICATION_STATUS).toEqual({
    'validation.failed': 400,
    'catalog.product-not-found': 404,
    'catalog.food-facts-changed': 409,
    'conflict.retry': 409,
  });
});

describe.each(TEST_MARKETS)('the food facts last verified routes over HTTP in %s', (code) => {
  let app: NestExpressApplication | undefined;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (_context: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  async function boot(env: Record<string, string> = {}) {
    ({ app } = await createTestApp({
      env,
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(PlatformFoodVerification)
          .useValue(stub('view'))
          .overrideProvider(PlatformFoodFactsConfirm)
          .useValue(stub('confirm')),
    }));
  }

  beforeEach(() => {
    fakes.reset();
    calls = [];
    next = ok(VIEW);
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function adminSession() {
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'Admin@Example.com', normalized: 'admin@example.com' },
      displayName: 'Admin',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      { marketId, tenantId: 'default' } as never,
      openSession({
        id: id<'Session'>(0xf401),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  it('reads and confirms with the path id, CSRF and a closed body', async () => {
    await boot();
    const headers = adminSession();
    const read = await http().get(ROOT).set(headers);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(VIEW);
    expect(read.headers['cache-control']).toBe('no-store');
    const confirmed = await http().post(`${ROOT}/confirm`).set(headers).send({ factsHash: HASH });
    expect(confirmed.status).toBe(200);
    expect(calls).toEqual([
      { name: 'view', input: { productId: PRODUCT } },
      { name: 'confirm', input: { factsHash: HASH, productId: PRODUCT } },
    ]);
    const { 'x-csrf-token': _csrf, ...noCsrf } = headers;
    void _csrf;
    expect(
      (await http().post(`${ROOT}/confirm`).set(noCsrf).send({ factsHash: HASH })).status,
    ).toBe(403);
    const extra = await http()
      .post(`${ROOT}/confirm`)
      .set(headers)
      .send({ factsHash: HASH, productId: id<'Product'>(0xbad) });
    expect(extra.status).toBe(400);
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['catalog.product-not-found', 404],
    ['catalog.food-facts-changed', 409],
    ['conflict.retry', 409],
  ])('answers %s with %i', async (refusal, status) => {
    await boot();
    const headers = adminSession();
    next = err({ code: refusal });
    const res = await http().post(`${ROOT}/confirm`).set(headers).send({ factsHash: HASH });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ code: refusal });
  });

  it('documents the routes and their error codes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    for (const root of [
      '/catalog/admin/platform-products/{productId}/food-verification',
      '/catalog/seller/products/{productId}/food-verification',
    ]) {
      expect(Object.keys(document.paths[root]!['get']!.responses).sort()).toEqual([
        '200',
        '400',
        '401',
        '403',
        '404',
      ]);
      expect(Object.keys(document.paths[`${root}/confirm`]!['post']!.responses).sort()).toEqual([
        '200',
        '400',
        '401',
        '403',
        '404',
        '409',
        '415',
      ]);
    }
  });
});
