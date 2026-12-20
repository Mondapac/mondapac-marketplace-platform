import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ReportDietMistake } from '../src/modules/catalog/application/use-cases/report-diet-mistake.use-case';
import { DIET_REPORT_STATUS } from '../src/modules/catalog/presentation/diet-report.controller';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The buyer's "Report a mistake" route over HTTP (diet and allergen DA2 part 4), with the real
// guards and controller and the use case stubbed (its rules are proved on PostgreSQL in
// test/db/catalog-diet-reports.db-spec.ts). Proved here: the customer session and CSRF, the closed
// JSON body, the status of each refusal, no-store, and that no log line holds the reason.

const START = Temporal.Instant.from('2026-12-20T05:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const PATH = '/catalog/food-facts/reports';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xc101);
const PRODUCT = id<'Product'>(0xd101);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the report to its exact status', () => {
  expect(DIET_REPORT_STATUS).toEqual({
    'validation.failed': 400,
    'catalog.food-data-off': 404,
    'catalog.product-not-found': 404,
    'catalog.diet-report-limit': 429,
    'conflict.retry': 409,
  });
});

describe.each(TEST_MARKETS)('the buyer diet report route over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { actor: unknown; input: unknown }[];
  let logLines: LogLine[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({ reported: true });
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ReportDietMistake)
          .useValue({
            execute: (context: { actor: unknown }, input: unknown) => {
              calls.push({ actor: context.actor, input });
              return Promise.resolve(next);
            },
          }),
    }));
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function customerSession() {
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'customer',
      email: { typed: 'Shopper@Example.com', normalized: 'shopper@example.com' },
      displayName: null,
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
        id: id<'Session'>(0xf301),
        marketId,
        accountId: ACCOUNT,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      cookie: `__Host-session-customer-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  it("passes the buyer's report to the use case and answers no-store", async () => {
    const headers = customerSession();
    const res = await http()
      .post(PATH)
      .set(headers)
      .send({ productId: PRODUCT, reason: 'allergen-not-listed' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reported: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.actor).toMatchObject({ population: 'customer', accountId: ACCOUNT });
    expect(calls[0]!.input).toEqual({ productId: PRODUCT, reason: 'allergen-not-listed' });
    // Codes only in the logs: never the reason a buyer picked.
    expect(JSON.stringify(logLines)).not.toContain('allergen-not-listed');
  });

  it('needs the CSRF token of the session, and takes a closed JSON body only', async () => {
    const headers = customerSession();
    const noCsrf = { 'x-market-id': headers['x-market-id'], cookie: headers.cookie };
    // Without a session the use case's gate answers access.unauthenticated (db spec).
    expect(
      (await http().post(PATH).set(noCsrf).send({ productId: PRODUCT, reason: 'other' })).status,
    ).toBe(403);
    const extra = await http()
      .post(PATH)
      .set(headers)
      .send({ productId: PRODUCT, reason: 'other', note: 'my words' });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'note', code: 'unknown-field' }] },
    });
    const text = await http()
      .post(PATH)
      .set({ ...headers, 'content-type': 'text/plain' })
      .send('productId');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it.each([
    ['catalog.food-data-off', 404],
    ['catalog.product-not-found', 404],
    ['catalog.diet-report-limit', 429],
    ['conflict.retry', 409],
  ])('answers %s with %i', async (refusal, status) => {
    const headers = customerSession();
    next = err({ code: refusal });
    const res = await http().post(PATH).set(headers).send({ productId: PRODUCT, reason: 'other' });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ code: refusal });
  });
});
