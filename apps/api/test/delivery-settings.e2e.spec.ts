import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ApprovePointsLimit } from '../src/modules/loyalty/application/use-cases/approve-points-limit.use-case';
import { CancelPointsLimit } from '../src/modules/loyalty/application/use-cases/cancel-points-limit.use-case';
import { ChangePointsLimit } from '../src/modules/loyalty/application/use-cases/change-points-limit.use-case';
import { ViewPointsLimitHistory } from '../src/modules/loyalty/application/use-cases/view-points-limit-history.use-case';
import { ViewPointsLimits } from '../src/modules/loyalty/application/use-cases/view-points-limits.use-case';
import { POINTS_LIMITS } from '../src/modules/loyalty/domain/points-limits';
import { ApprovePromotionLimit } from '../src/modules/promotions/application/use-cases/approve-promotion-limit.use-case';
import { CancelPromotionLimit } from '../src/modules/promotions/application/use-cases/cancel-promotion-limit.use-case';
import { ChangePromotionLimit } from '../src/modules/promotions/application/use-cases/change-promotion-limit.use-case';
import { ViewPromotionLimitHistory } from '../src/modules/promotions/application/use-cases/view-promotion-limit-history.use-case';
import { ViewPromotionLimits } from '../src/modules/promotions/application/use-cases/view-promotion-limits.use-case';
import { PROMOTION_LIMITS } from '../src/modules/promotions/domain/promotion-limits';
import { CancelMinimumOrderLimit } from '../src/modules/sellers/application/use-cases/cancel-minimum-order-limit.use-case';
import { ViewMinimumOrderLimitHistory } from '../src/modules/sellers/application/use-cases/view-minimum-order-limit-history.use-case';
import { ViewDeliveryLimitHistory } from '../src/modules/shipping/application/use-cases/view-delivery-limit-history.use-case';
import { ChangeMinimumOrderLimit } from '../src/modules/sellers/application/use-cases/change-minimum-order-limit.use-case';
import { ViewMinimumOrderLimits } from '../src/modules/sellers/application/use-cases/view-minimum-order-limits.use-case';
import { MINIMUM_ORDER_LIMITS } from '../src/modules/sellers/domain/minimum-order';
import { CancelDeliveryLimit } from '../src/modules/shipping/application/use-cases/cancel-delivery-limit.use-case';
import { ChangeDeliveryLimit } from '../src/modules/shipping/application/use-cases/change-delivery-limit.use-case';
import { SetDeliverySettings } from '../src/modules/shipping/application/use-cases/set-delivery-settings.use-case';
import { SetSellerDeliveryMethods } from '../src/modules/shipping/application/use-cases/set-seller-delivery-methods.use-case';
import { ViewDeliveryLimits } from '../src/modules/shipping/application/use-cases/view-delivery-limits.use-case';
import { ViewDeliverySettingsHistory } from '../src/modules/shipping/application/use-cases/view-delivery-settings-history.use-case';
import { ViewDeliverySettings } from '../src/modules/shipping/application/use-cases/view-delivery-settings.use-case';
import { ViewSellerDeliveryMethods } from '../src/modules/shipping/application/use-cases/view-seller-delivery-methods.use-case';
import { DELIVERY_LIMITS } from '../src/modules/shipping/domain/delivery-limits';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The delivery-settings admin routes, and the dated limits of every module, over HTTP: the real guards and controllers, stubbed use cases.
// This proves the admin session, CSRF, the closed bodies, the status of each refusal, the answer
// shape and `no-store`. The use cases have their own specs.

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
const PROMOTION_LIMITS_URL = '/promotions/admin/limits';
const POINTS_LIMITS_URL = '/loyalty/admin/limits';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('delivery settings over HTTP in market %s', (code) => {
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
          .overrideProvider(ViewDeliverySettings)
          .useValue(stub('view'))
          .overrideProvider(ViewDeliverySettingsHistory)
          .useValue(stub('history'))
          .overrideProvider(SetDeliverySettings)
          .useValue(stub('save'))
          .overrideProvider(ViewSellerDeliveryMethods)
          .useValue(stub('view-seller'))
          .overrideProvider(SetSellerDeliveryMethods)
          .useValue(stub('save-seller'))
          .overrideProvider(ViewDeliveryLimits)
          .useValue(stub('limits'))
          .overrideProvider(ChangeDeliveryLimit)
          .useValue(stub('change-limit'))
          .overrideProvider(CancelDeliveryLimit)
          .useValue(stub('cancel-limit'))
          .overrideProvider(ViewMinimumOrderLimits)
          .useValue(stub('minimum-order'))
          .overrideProvider(ChangeMinimumOrderLimit)
          .useValue(stub('change-minimum-order'))
          .overrideProvider(CancelMinimumOrderLimit)
          .useValue(stub('cancel-minimum-order'))
          .overrideProvider(ViewMinimumOrderLimitHistory)
          .useValue(stub('minimum-order-history'))
          .overrideProvider(ViewDeliveryLimitHistory)
          .useValue(stub('limit-history'))
          .overrideProvider(ViewPromotionLimits)
          .useValue(stub('promotion-limits'))
          .overrideProvider(ChangePromotionLimit)
          .useValue(stub('change-promotion-limit'))
          .overrideProvider(ApprovePromotionLimit)
          .useValue(stub('approve-promotion-limit'))
          .overrideProvider(CancelPromotionLimit)
          .useValue(stub('cancel-promotion-limit'))
          .overrideProvider(ViewPromotionLimitHistory)
          .useValue(stub('promotion-limit-history'))
          .overrideProvider(ViewPointsLimits)
          .useValue(stub('points-limits'))
          .overrideProvider(ChangePointsLimit)
          .useValue(stub('change-points-limit'))
          .overrideProvider(ApprovePointsLimit)
          .useValue(stub('approve-points-limit'))
          .overrideProvider(CancelPointsLimit)
          .useValue(stub('cancel-points-limit'))
          .overrideProvider(ViewPointsLimitHistory)
          .useValue(stub('points-limit-history')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'dset-seed-0001'), {});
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
  const BASE = '/shipping/admin';
  const SETTINGS_URL = `${BASE}/delivery-settings`;
  const SELLER_URL = `${BASE}/sellers/${SELLER}/delivery-methods`;
  const view = {
    settings: {
      enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
      sameDayCutoffMinutes: 630,
      scheduledDaysAhead: 5,
      scheduledWindowMinutes: 90,
      margin: { kind: 'percent' as const, basisPoints: 1000 },
      roundingStepMinor: 5,
      version: 3,
    },
    currency: code === 'AU' ? 'AUD' : 'JPY',
    marketZone: code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo',
    review: { reviewed: true, risk: 'medium' as const },
    request: null,
  };
  const request_ = {
    enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
    sameDayCutoff: '10:30',
    scheduledDaysAhead: 5,
    scheduledWindowMinutes: 90,
    margin: { kind: 'percent', basisPoints: 1000 },
    roundingStepMinor: 5,
    expectedVersion: 3,
  };
  const sellerView = {
    sellerId: SELLER,
    supported: ['pickup', 'scheduled'],
    platformEnabled: { pickup: true, instant: true, same_day: false, scheduled: true },
    review: { reviewed: true, risk: 'medium' as const },
    request: null,
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({ ...view, lastChanged: LAST_CHANGED });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('reads the settings with the cut-off as HH:MM, the margin, the steps and no-store', async () => {
    await boot();

    const res = await call('get', 'admin', SETTINGS_URL, admin());

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
      sameDayCutoff: '10:30',
      scheduledDaysAhead: 5,
      scheduledWindowMinutes: 90,
      margin: { kind: 'percent', basisPoints: 1000 },
      roundingStepMinor: 5,
      version: 3,
      currency: view.currency,
      marketZone: view.marketZone,
      roundingSteps: [1, 5, 10, 50, 100],
      lastChanged: LAST_CHANGED_BODY,
      review: { reviewed: true, risk: 'medium' },
    });
    expect(calls).toEqual([{ name: 'view', input: {} }]);
  });

  it('saves the whole set, passing the closed body to the use case', async () => {
    await boot();

    const res = await call('put', 'admin', SETTINGS_URL, admin(), request_);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ name: 'save', input: request_ }]);
    expect(res.body).toMatchObject({ request: null, review: { reviewed: true, risk: 'medium' } });
  });

  it('passes the note of a save and answers the request it opened', async () => {
    await boot();
    const opened = { id: id<'SystemRequest'>(0xe1), number: 7 };
    next = ok({ ...view, request: opened, lastChanged: LAST_CHANGED });

    const res = await call('put', 'admin', SETTINGS_URL, admin(), { ...request_, note: 'Why' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ request: { id: opened.id, number: 7 } });
    expect(calls).toEqual([{ name: 'save', input: { ...request_, note: 'Why' } }]);

    next = err({ code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] });
    const refused = await call('put', 'admin', SETTINGS_URL, admin(), request_);
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      details: { fields: [{ path: 'note', code: 'required' }] },
    });
  });

  it('lists the history for an admin and passes the paging', async () => {
    await boot();
    const row = { id: 'row-1', ...LAST_CHANGED, fields: ['sameDayCutoffMinutes'] };
    next = ok({ items: [row], next: null });
    const session = admin();
    const read = await call('get', 'admin', `${SETTINGS_URL}/history?limit=5&after=abc`, session);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      items: [{ id: 'row-1', ...LAST_CHANGED_BODY, fields: ['sameDayCutoffMinutes'] }],
      next: null,
    });
    expect(calls).toEqual([{ name: 'history', input: { after: 'abc', limit: 5 } }]);

    next = err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
    const bad = await call('get', 'admin', `${SETTINGS_URL}/history?limit=x`, session);
    expect(bad.status).toBe(400);
    expect(calls.at(-1)).toEqual({ name: 'history', input: { after: null, limit: 'invalid' } });

    // The controller only authenticates; the use case decides (application-layer authorisation).
    next = err({ code: 'access.denied' });
    expect((await call('get', 'admin', `${SETTINGS_URL}/history`, session)).status).toBe(403);
  });

  it('reads and sets the methods of a seller', async () => {
    await boot();
    const session = admin();
    next = ok(sellerView);

    const read = await call('get', 'admin', SELLER_URL, session);
    next = ok({ ...sellerView, request: { id: id<'SystemRequest'>(0xe2), number: 8 } });
    const saved = await call('put', 'admin', SELLER_URL, session, {
      supported: ['pickup', 'scheduled'],
      note: 'Capacity',
    });

    expect(read.status).toBe(200);
    expect(read.body).toEqual({
      sellerId: SELLER,
      supported: ['pickup', 'scheduled'],
      platformEnabled: sellerView.platformEnabled,
      review: { reviewed: true, risk: 'medium' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ request: { id: id<'SystemRequest'>(0xe2), number: 8 } });
    expect(calls).toEqual([
      { name: 'view-seller', input: { sellerId: SELLER } },
      {
        name: 'save-seller',
        input: { sellerId: SELLER, supported: ['pickup', 'scheduled'], note: 'Capacity' },
      },
    ]);
  });

  it('refuses a write without CSRF, with a stray field and not as JSON', async () => {
    await boot();
    const session = admin();

    expect(
      (await call('put', 'admin', SETTINGS_URL, { cookie: session.cookie }, request_)).status,
    ).toBe(403);
    const extra = await call('put', 'admin', SETTINGS_URL, session, { ...request_, margin2: 1 });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'margin2', code: 'unknown-field' }] },
    });
    const seller = await call('put', 'admin', SELLER_URL, session, { supported: [], extra: 1 });
    expect(seller.status).toBe(400);
    const text = await http()
      .put(SETTINGS_URL)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('keeps a seller session out of the admin routes', async () => {
    await boot();

    const res = await call('put', 'seller', SETTINGS_URL, sessionOf('seller', 1), request_);

    expect([401, 403]).toContain(res.status);
    expect(calls).toEqual([]);
  });

  it('maps invalid, stale version, unknown seller, denied and unavailable', async () => {
    await boot();
    const session = admin();
    const put = () => call('put', 'admin', SETTINGS_URL, session, request_);

    next = err({ code: 'validation.failed', fields: [{ path: 'sameDayCutoff', code: 'format' }] });
    const invalid = await put();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({
      details: { fields: [{ path: 'sameDayCutoff', code: 'format' }] },
    });
    next = err({ code: 'shipping.delivery-settings-conflict' });
    const stale = await put();
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ statusCode: 409, code: 'shipping.delivery-settings-conflict' });
    // The winning save: who and when.
    next = err({ code: 'shipping.delivery-settings-conflict', lastChanged: LAST_CHANGED });
    expect((await put()).body).toEqual({
      statusCode: 409,
      code: 'shipping.delivery-settings-conflict',
      details: { lastChanged: LAST_CHANGED_BODY },
    });
    next = err({ code: 'access.denied' });
    expect((await put()).status).toBe(403);
    next = err({ code: 'shipping.seller-not-found' });
    expect((await call('get', 'admin', SELLER_URL, session)).status).toBe(404);
    next = err({ code: 'shipping.unavailable' });
    expect((await call('get', 'admin', SELLER_URL, session)).status).toBe(503);
  });

  describe.each([
    [
      `${BASE}/delivery-limits`,
      DELIVERY_LIMITS[0]!,
      'limits',
      'change-limit',
      'cancel-limit',
      'limit-history',
    ],
    [
      '/sellers/admin/minimum-order-limit',
      MINIMUM_ORDER_LIMITS[0],
      'minimum-order',
      'change-minimum-order',
      'cancel-minimum-order',
      'minimum-order-history',
    ],
    [
      PROMOTION_LIMITS_URL,
      PROMOTION_LIMITS[0]!,
      'promotion-limits',
      'change-promotion-limit',
      'cancel-promotion-limit',
      'promotion-limit-history',
    ],
    [
      POINTS_LIMITS_URL,
      POINTS_LIMITS[0]!,
      'points-limits',
      'change-points-limit',
      'cancel-points-limit',
      'points-limit-history',
    ],
  ])('the dated limits of %s', (url, definition, viewed, changed, cancelled, history) => {
    const change = {
      setting: definition.setting,
      amount: '2000',
      followsId: null,
      reason: 'Agreed with finance',
    };

    it('reads the limits with no-store', async () => {
      await boot();
      next = ok({
        currency: view.currency,
        limits: [{ definition, amount: 1500n, since: null, followsId: null, pending: null }],
      });

      const res = await call('get', 'admin', url, admin());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        currency: view.currency,
        limits: [{ setting: definition.setting, amount: '1500', since: null, pending: null }],
      });
      expect(calls.map(({ name }) => name)).toEqual([viewed]);
    });

    it('passes the closed body of a change on, and says when it starts', async () => {
      await boot();
      const startsAt = Temporal.Instant.from('2026-10-17T10:00:00Z');
      next = ok({ id: id(0xe2), startsAt });

      const res = await call('post', 'admin', url, admin(), change);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: id(0xe2), startsAt: '2026-10-17T10:00:00Z' });
      expect(calls).toEqual([{ name: changed, input: change }]);
    });

    it('refuses an unknown key, a missing CSRF token and a seller before the use case', async () => {
      await boot();
      const session = admin();

      const open = await call('post', 'admin', url, session, { ...change, extra: 1 });
      const noCsrf = await call('post', 'admin', url, { cookie: session.cookie }, change);
      const seller = await call('post', 'seller', url, sessionOf('seller', 1), change);

      expect(open.status).toBe(400);
      expect(noCsrf.status).toBe(403);
      expect([401, 403]).toContain(seller.status);
      expect(calls).toEqual([]);
    });

    it('answers each refusal with its status and names the field', async () => {
      await boot();
      const session = admin();
      const fields = [{ path: 'amount', code: 'order' }];
      for (const [refusal, status] of [
        ['validation.failed', 400],
        ['second-factor.required', 403],
        ['limit.not-found', 404],
        ['conflict.stale', 409],
        ['limit.pending', 409],
        ['access.unavailable', 503],
      ] as const) {
        next = err({ code: refusal, fields });

        const res = await call('post', 'admin', url, session, change);

        expect(res.status).toBe(status);
        expect(res.body).toMatchObject({ code: refusal, details: { fields } });
      }
    });

    it('cancels a change by its id', async () => {
      await boot();
      next = ok({ id: id(0xe2), startsAt: null });

      const reason = 'Not needed any more';
      const res = await call('post', 'admin', `${url}/${id(0xe2)}/cancel`, admin(), { reason });

      expect(res.status).toBe(200);
      expect(calls).toEqual([{ name: cancelled, input: { id: id(0xe2), reason } }]);
    });

    it('answers the history with the amount each change replaced', async () => {
      await boot();
      const at = Temporal.Instant.from('2026-10-14T10:00:00Z');
      next = ok([
        {
          version: {
            id: id(0xe2),
            setting: definition.setting,
            amount: 2000n,
            amountBefore: 1500n,
            supersedesId: null,
            reason: 'Agreed with finance',
            requestedAt: at,
            requestedBy: id(1),
            needsApproval: false,
            approvedAt: null,
            approvedBy: null,
            startsAt: at,
            cancelledAt: null,
            cancelledBy: null,
            cancelReason: null,
          },
          requestedBy: 'Sara',
          approvedBy: null,
          cancelledBy: null,
        },
      ]);

      const res = await call('get', 'admin', `${url}/history`, admin());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        changes: [{ before: '1500', amount: '2000', requestedBy: 'Sara' }],
      });
      expect(calls.map(({ name }) => name)).toEqual([history]);
    });
  });

  it.each([
    [PROMOTION_LIMITS_URL, 'approve-promotion-limit'],
    [POINTS_LIMITS_URL, 'approve-points-limit'],
  ])(
    'approves a change of %s by its id with a closed body, and passes a refusal on',
    async (of, name) => {
      await boot();
      const session = admin();
      const url = `${of}/${id(0xe2)}/approve`;
      next = ok({ id: id(0xe2), startsAt: Temporal.Instant.from('2026-10-17T10:00:00Z') });

      const approved = await call('post', 'admin', url, session, {});

      expect(approved.status).toBe(200);
      expect(approved.body).toEqual({ id: id(0xe2), startsAt: '2026-10-17T10:00:00Z' });
      expect(calls).toEqual([{ name, input: { id: id(0xe2) } }]);

      calls = [];
      expect((await call('post', 'admin', url, session, { amount: '1' })).status).toBe(400);
      expect((await call('post', 'admin', url, { cookie: session.cookie }, {})).status).toBe(403);
      expect(calls).toEqual([]);

      next = err({ code: 'limit.second-admin-required' });
      const own = await call('post', 'admin', url, session, {});
      expect(own.status).toBe(409);
      expect(own.body).toMatchObject({ code: 'limit.second-admin-required' });
    },
  );
});
