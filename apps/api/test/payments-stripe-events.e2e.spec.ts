import { Readable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ExportStripeEvents } from '../src/modules/payments/application/use-cases/export-stripe-events.use-case';
import { ListStripeEvents } from '../src/modules/payments/application/use-cases/list-stripe-events.use-case';
import { RerunStripeEvent } from '../src/modules/payments/application/use-cases/rerun-stripe-event.use-case';
import { ReviewStripeEvent } from '../src/modules/payments/application/use-cases/review-stripe-event.use-case';
import { StripeEventRerunProbe } from '../src/modules/payments/application/use-cases/stripe-event-rerun-probe.use-case';
import { StripeEventReviewProbe } from '../src/modules/payments/application/use-cases/stripe-event-review-probe.use-case';
import { ViewStripeEvent } from '../src/modules/payments/application/use-cases/view-stripe-event.use-case';
import {
  PAYMENTS_STRIPE_EVENT_RERUN,
  PAYMENTS_STRIPE_EVENT_REVIEW,
  PAYMENTS_STRIPE_EVENT_VIEW,
} from '../src/modules/payments/contracts/permissions';
import { PAYMENTS_STEP_UP_ACTIONS } from '../src/modules/payments/contracts/step-up';
import { STRIPE_EVENT_STATUS } from '../src/modules/payments/presentation/admin-stripe-events.controller';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The Stripe event routes of the admin panel (accounting 1.5) over HTTP: the real guards and
// controller with stub use cases, so this proves the session, the panel population, CSRF, the empty
// body, the status of each refusal, the answer shape and `no-store`. What the use cases do is in
// admin-stripe-event-flow.spec.ts.

const START = Temporal.Instant.from('2026-12-20T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNTS = { admin: id<'Account'>(0xa001), seller: id<'Account'>(0xa101) };
const BASE = '/payments/admin/stripe-events';
const ACTION = 'payments.stripe-event.rerun';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const row = {
  eventId: 'evt_1AbCdEf',
  kind: 'card-payment',
  type: 'payment_intent.amount_capturable_updated',
  objectId: 'pi_1AbCdEf',
  state: 'failed',
  outcome: 'failed',
  receivedAt: START,
  tries: 12,
  nextTryAt: null,
  finishedAt: START.add({ hours: 4 }),
  runAgain: false,
  reviewedAt: null,
  actions: ['open', 'rerun'],
};
const shown = {
  ...row,
  receivedAt: START.toString(),
  finishedAt: START.add({ hours: 4 }).toString(),
};

it('maps every refusal of the Stripe event routes to its exact status', () => {
  expect(STRIPE_EVENT_STATUS).toMatchObject({
    'validation.failed': 400,
    'payments.stripe-event.not-found': 404,
    'payments.stripe-event.not-failed': 409,
    'payments.stripe-event.not-ours': 409,
    'payments.stripe-event.not-reviewable': 409,
    'payments.stripe-event.already-reviewed': 409,
    'payments.stripe-unavailable': 503,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'batch.too-large': 413,
    'access.denied': 403,
    'access.unavailable': 503,
  });
});

it('protects running an event again, with a code that no setting can switch off', () => {
  expect(
    [PAYMENTS_STRIPE_EVENT_VIEW, PAYMENTS_STRIPE_EVENT_RERUN, PAYMENTS_STRIPE_EVENT_REVIEW].map(
      (p) => [p.key, p.scope, p.protected],
    ),
  ).toEqual([
    ['payments.stripe-event.view', 'platform', false],
    ['payments.stripe-event.rerun', 'platform', true],
    ['payments.stripe-event.review', 'platform', false],
  ]);
  expect(PAYMENTS_STEP_UP_ACTIONS.find(({ key }) => key === ACTION)).toEqual({
    key: ACTION,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    // The code is given for one event and its last failure.
    subjectBound: true,
  });
  const rules = [
    ListStripeEvents,
    ExportStripeEvents,
    ViewStripeEvent,
    RerunStripeEvent,
    StripeEventRerunProbe,
    ReviewStripeEvent,
    StripeEventReviewProbe,
  ].map(({ access }) => access.rule);
  const view = { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_VIEW.key] };
  const rerun = { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_RERUN.key] };
  const review = { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_REVIEW.key] };
  expect(rules).toEqual([view, view, view, rerun, rerun, review, review]);
});

describe.each(TEST_MARKETS)('the Stripe event routes in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  let actors: string[];
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (context: CallContext, input: unknown) => {
      actors.push(context.actor.kind);
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actors = [];
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ListStripeEvents)
          .useValue(stub('list'))
          .overrideProvider(ExportStripeEvents)
          .useValue(stub('export'))
          .overrideProvider(ViewStripeEvent)
          .useValue(stub('view'))
          .overrideProvider(RerunStripeEvent)
          .useValue(stub('rerun'))
          .overrideProvider(ReviewStripeEvent)
          .useValue(stub('review')),
    }));
    for (const population of ['admin', 'seller'] as const) {
      fakes.seedAccount({
        id: ACCOUNTS[population],
        marketId,
        population,
        email: {
          typed: `${population}@example.com`,
          normalized: `${population}@example.com`,
        },
        displayName: population,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
  }, 60_000);
  afterEach(async () => {
    await app?.close();
  });

  function admin(): { cookie: string; 'x-csrf-token': string } {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ACCOUNTS.admin,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const call = (
    method: 'get' | 'post',
    path: string,
    headers: Record<string, string>,
    payload?: object,
  ) => {
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };
  const refused = async (test: request.Test) => {
    const answer = await test;
    return [answer.status, (answer.body as { code: string }).code];
  };

  it('answers the list, the file and one event, never cached', async () => {
    const session = admin();
    next = ok({
      events: [row],
      counts: { attention: 1, failed: 1, waiting: 0, refused: 0, rerun: 0 },
      total: 1,
      page: 2,
      pageSize: 25,
      nextCursor: null,
    });
    const listed = await call('get', `${BASE}?view=failed&page=2&kind=dispute`, session);
    expect(listed.status).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(listed.body).toEqual({
      events: [shown],
      counts: { attention: 1, failed: 1, waiting: 0, refused: 0, rerun: 0 },
      total: 1,
      page: 2,
      pageSize: 25,
      nextCursor: null,
    });

    next = ok({
      filename: 'stripe-events-2026-12-20.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: Readable.from(['a,b\r\n']),
    });
    const file = await call('get', `${BASE}/export?ids=evt_1`, session);
    expect(file.headers['content-disposition']).toContain('stripe-events-2026-12-20.csv');
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.text).toBe('a,b\r\n');

    const rerun = { requestedAt: START, requestedBy: ACCOUNTS.admin, requestedByName: null };
    const review = {
      reviewedAt: START,
      reviewedBy: ACCOUNTS.admin,
      reviewedByName: 'Dana Ali',
      note: 'Refunded in Stripe',
    };
    next = ok({ ...row, reruns: [rerun], review, reviewedAt: START });
    const one = await call('get', `${BASE}/evt_1AbCdEf`, session);
    expect(one.headers['cache-control']).toBe('no-store');
    expect(one.body).toEqual({
      ...shown,
      reruns: [{ ...rerun, requestedAt: START.toString() }],
      review: { ...review, reviewedAt: START.toString() },
      reviewedAt: START.toString(),
    });
    expect(calls).toEqual([
      { name: 'list', input: { view: 'failed', page: 2, kind: 'dispute' } },
      { name: 'export', input: { ids: 'evt_1' } },
      { name: 'view', input: { eventId: 'evt_1AbCdEf' } },
    ]);
  });

  it('runs an event again only with the CSRF token, an empty JSON body and a code for it', async () => {
    const session = admin();
    const path = `${BASE}/evt_1AbCdEf/rerun`;
    next = ok({ eventId: 'evt_1AbCdEf', requestedAt: START });
    expect(await refused(call('post', path, { cookie: session.cookie }, {}))).toEqual([
      403,
      'request.csrf',
    ]);
    expect(await refused(call('post', path, session, { force: true }))).toEqual([
      400,
      'validation.failed',
    ]);
    expect(await refused(call('post', path, session))).toEqual([415, 'request.body-unsupported']);
    expect(calls).toEqual([]);

    const subject = 'a'.repeat(64);
    next = err({ code: 'second-factor.required', actionKey: ACTION, subject });
    const asked = await call('post', path, session, {});
    expect([asked.status, asked.body]).toEqual([
      403,
      {
        statusCode: 403,
        code: 'second-factor.required',
        details: { actionKey: ACTION, subject },
      },
    ]);

    next = ok({ eventId: 'evt_1AbCdEf', requestedAt: START });
    const queued = await call('post', path, session, {});
    expect(queued.headers['cache-control']).toBe('no-store');
    expect([queued.status, queued.body]).toEqual([
      200,
      { eventId: 'evt_1AbCdEf', requestedAt: START.toString() },
    ]);
    expect(calls.at(-1)).toEqual({ name: 'rerun', input: { eventId: 'evt_1AbCdEf' } });

    for (const [refusal, status] of [
      ['payments.stripe-event.not-failed', 409],
      ['payments.stripe-event.not-ours', 409],
      ['payments.stripe-unavailable', 503],
      ['payments.stripe-event.not-found', 404],
      ['access.denied', 403],
    ] as const) {
      next = err({ code: refusal });
      expect(await refused(call('post', path, session, {}))).toEqual([status, refusal]);
    }
  });

  it('marks an event as reviewed only with the CSRF token and a body with nothing but a note', async () => {
    const session = admin();
    const path = `${BASE}/evt_1AbCdEf/review`;
    const body = { note: 'Refunded in Stripe' };
    next = ok({ eventId: 'evt_1AbCdEf', reviewedAt: START });
    expect(await refused(call('post', path, { cookie: session.cookie }, body))).toEqual([
      403,
      'request.csrf',
    ]);
    expect(await refused(call('post', path, session, { ...body, by: 'x' }))).toEqual([
      400,
      'validation.failed',
    ]);
    expect(await refused(call('post', path, session))).toEqual([415, 'request.body-unsupported']);
    expect(calls).toEqual([]);

    const done = await call('post', path, session, body);
    expect(done.headers['cache-control']).toBe('no-store');
    expect([done.status, done.body]).toEqual([
      200,
      { eventId: 'evt_1AbCdEf', reviewedAt: START.toString() },
    ]);
    expect(calls).toEqual([{ name: 'review', input: { eventId: 'evt_1AbCdEf', ...body } }]);

    for (const refusal of ['not-reviewable', 'already-reviewed']) {
      next = err({ code: `payments.stripe-event.${refusal}` });
      expect(await refused(call('post', path, session, body))).toEqual([
        409,
        `payments.stripe-event.${refusal}`,
      ]);
    }
  });

  it('hands a caller without a session on as anonymous, whom every access rule refuses', async () => {
    next = err({ code: 'access.denied' });
    for (const path of [BASE, `${BASE}/export`, `${BASE}/evt_1`]) {
      expect(await refused(call('get', path, {}))).toEqual([403, 'access.denied']);
    }
    for (const action of ['rerun', 'review']) {
      expect(await refused(call('post', `${BASE}/evt_1/${action}`, {}, {}))).toEqual([
        403,
        'access.denied',
      ]);
    }
    expect(new Set(actors)).toEqual(new Set(['anonymous']));
  });
});
