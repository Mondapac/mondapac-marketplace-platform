import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SAVED_FILTER_STORE } from '../src/modules/lists/contracts';
import { SAVED_FILTER_STATUS } from '../src/modules/lists/presentation/saved-filter.controller';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { MemorySavedFilterStore } from './support/lists-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The saved filters of the admin lists over HTTP (catalog design 9.2d): the real guards,
// controllers, gates and use cases, with identity's ports and the filter store as in-memory fakes.
// Proved here: the admin session and the CSRF token, the view key (the seeded Viewer holds it and
// nothing more), the share key (the seeded Catalogue Moderator holds it), the closed body, the
// statuses, who may change a filter somebody shared, and that a Market never sees another's
// filters. The SQL is in test/db/catalog-saved-filters.db-spec.ts.

const START = Temporal.Instant.from('2026-10-31T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const LIST = 'admin.catalog.products';
/** The id a create answered (the HTTP body is untyped). */
const idOf = (response: { readonly body: unknown }): string => (response.body as { id: string }).id;

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const VIEWER = id<'Account'>(0xa002);
const OTHER_VIEWER = id<'Account'>(0xa004);
const MODERATOR = id<'Account'>(0xa005);
const NO_KEY = id<'Account'>(0xa003);
const NO_KEY_ROLE = id<'Role'>(0xc0f2);
const PHASE3 = id<'Account'>(0xa006);
const PHASE3_ROLE = id<'Role'>(0xc0f3);
const PHASE3_SHARER = id<'Account'>(0xa007);
const PHASE3_SHARER_ROLE = id<'Role'>(0xc0f4);

/**
 * The phase 3 certification and sellers lists: each with the key its list route checks, the
 * module's share key, a document its panel saves and one the list refuses.
 */
const PHASE3_LISTS = [
  {
    listKey: 'admin.certification.issuer-requests',
    viewKey: 'certification.issuer.view',
    shareKey: 'certification.saved-filter.share',
    payload: {
      v: 1,
      view: 'all',
      filters: { type: 'halal', submitted: 'last-7-days' },
      sort: 'type',
      direction: 'desc',
    },
    bad: { v: 1, view: 'all', filters: { sellerId: 'x' } },
    badPath: 'payload.filters.sellerId',
  },
  {
    listKey: 'admin.certification.review-queue',
    viewKey: 'certification.seller-certificate.view',
    shareKey: 'certification.saved-filter.share',
    payload: {
      v: 1,
      view: 'renewal',
      filters: { submitted: 'this-month' },
      sort: 'queue',
      direction: 'asc',
    },
    bad: { v: 1, view: 'expired' },
    badPath: 'payload.view',
  },
  {
    listKey: 'admin.sellers.health-queue',
    viewKey: 'sellers.seller.view',
    shareKey: 'sellers.saved-filter.share',
    payload: {
      v: 1,
      view: 'late-ready',
      filters: { minScore: '10', maxScore: '40' },
      sort: 'score',
      direction: 'asc',
    },
    bad: { v: 1, view: 'all', filters: { minScore: '60', maxScore: '20' } },
    badPath: 'payload.filters.maxScore',
  },
  {
    listKey: 'admin.sellers.list',
    viewKey: 'sellers.seller.view',
    shareKey: 'sellers.saved-filter.share',
    payload: {
      v: 1,
      view: 'incomplete',
      filters: { outsideArea: true, areaCode: 'greater-brisbane' },
      sort: 'name',
      direction: 'asc',
    },
    bad: { v: 1, view: 'approved', sort: 'name' },
    badPath: 'payload.sort',
  },
] as const;

const PHASE4 = id<'Account'>(0xa030);
const PHASE4_ROLE = id<'Role'>(0xc0f6);
const PHASE4_SHARER = id<'Account'>(0xa031);
const PHASE4_SHARER_ROLE = id<'Role'>(0xc0f7);
const PHASE4_SHARE_ONLY = id<'Account'>(0xa032);
const PHASE4_SHARE_ONLY_ROLE = id<'Role'>(0xc0f8);

/** The phase 4 lists (PR10): each with its view key and a document its list accepts. */
const PHASE4_LISTS = [
  {
    // Phase 3 list 19, checked with the generic phase 4 cases: its share key is pricing's own.
    listKey: 'admin.pricing.price-holds',
    viewKey: 'pricing.price-hold.view',
    shareKey: 'pricing.price-hold-saved-filter.share',
    payload: {
      v: 1,
      view: 'up',
      filters: { kind: 'special', minAmount: '500' },
      sort: 'amount',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.commission-payouts.payouts',
    viewKey: 'commission-payouts.payout.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'paid',
      filters: { approvalMode: 'AUTO' },
      sort: 'amount',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.commission-payouts.disputes',
    viewKey: 'commission-payouts.dispute.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'all',
      filters: { money: 'withdrawn' },
      sort: 'opened',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.commission-payouts.money-differences',
    viewKey: 'commission-payouts.money-check.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'closed',
      filters: { check: 'store-credit' },
      sort: 'last-found',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.commission-payouts.seller-ledger',
    viewKey: 'commission-payouts.settlement.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: { v: 1, view: 'all', filters: { side: 'debit' }, sort: 'amount', direction: 'desc' },
  },
  {
    listKey: 'admin.commission-payouts.ledger',
    viewKey: 'commission-payouts.settlement.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: { v: 1, view: 'all', filters: { side: 'debit' }, sort: 'recorded', direction: 'desc' },
  },
  {
    listKey: 'admin.commission-payouts.seller-holds',
    viewKey: 'commission-payouts.settlement.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'all',
      filters: { status: 'active' },
      sort: 'placed',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.commission-payouts.payout-orders',
    viewKey: 'commission-payouts.payout.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'refunded',
      filters: { paid: 'last-30-days', minAmount: '5000' },
      sort: 'net',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.commission-payouts.held-money',
    viewKey: 'commission-payouts.settlement.view',
    shareKey: 'commission-payouts.saved-filter.share',
    payload: {
      v: 1,
      view: 'over-14-days',
      filters: { reason: 'account-not-ready', minAmount: '500' },
      sort: 'amount',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.payments.connected-accounts',
    viewKey: 'payments.connected-account.view',
    shareKey: 'payments.saved-filter.share',
    payload: {
      v: 1,
      view: 'restricted',
      filters: { ready: 'no', created: 'last-7-days' },
      sort: 'created',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.payments.stripe-events',
    viewKey: 'payments.stripe-event.view',
    shareKey: 'payments.saved-filter.share',
    payload: {
      v: 1,
      view: 'rerun',
      filters: { kind: 'dispute', received: 'last-7-days' },
      sort: 'received',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.shipping.courier-invoices',
    viewKey: 'shipping.courier-invoice.view',
    shareKey: 'shipping.saved-filter.share',
    payload: {
      v: 1,
      view: 'not-finished',
      filters: { difference: 'over' },
      sort: 'issued',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.shipping.courier-invoice-lines',
    viewKey: 'shipping.courier-invoice.view',
    shareKey: 'shipping.saved-filter.share',
    payload: {
      v: 1,
      view: 'problems',
      filters: { decision: 'none' },
      sort: 'row',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.wallet.credit-requests',
    viewKey: 'wallet.credit.view',
    shareKey: 'wallet.saved-filter.share',
    payload: {
      v: 1,
      view: 'pending',
      filters: { requestedBy: 'me' },
      sort: 'requested',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.customers.deletion-requests',
    viewKey: 'customers.account-deletion-requests.view',
    shareKey: 'customers.saved-filter.share',
    payload: { v: 1, view: 'pending', filters: {}, sort: 'scheduled', direction: 'asc' },
  },
  {
    listKey: 'admin.blog.posts',
    viewKey: 'blog.post.read',
    shareKey: 'blog.saved-filter.share',
    payload: {
      v: 1,
      view: 'all',
      q: 'eid',
      filters: { kind: 'event' },
      sort: 'created',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.blog.tags',
    viewKey: 'blog.post.read',
    shareKey: 'blog.saved-filter.share',
    payload: {
      v: 1,
      q: 'lamb',
      filters: { filter: 'unused', visibility: 'shown' },
      sort: 'posts',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.promotions.promotions',
    viewKey: 'promotions.promotion.view',
    shareKey: 'promotions.promotion.manage',
    payload: {
      v: 1,
      view: 'active',
      q: 'eid',
      filters: { owner: 'PLATFORM', budget: 'warning' },
      sort: 'ends',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.promotions.coupons',
    viewKey: 'promotions.promotion.view',
    shareKey: 'promotions.promotion.manage',
    payload: {
      v: 1,
      view: 'used-up',
      q: 'late',
      filters: { kind: 'PERSONAL', source: 'APOLOGY' },
      sort: 'uses',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.promotions.referrals',
    viewKey: 'promotions.referral.view',
    shareKey: 'promotions.referral.decide',
    payload: {
      v: 1,
      view: 'review',
      filters: { reason: 'SAME_ADDRESS,CARD_UNKNOWN' },
      sort: 'held',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.marketing.campaigns',
    viewKey: 'marketing.campaign.view',
    shareKey: 'marketing.campaign.manage',
    payload: {
      v: 1,
      view: 'running',
      q: 'ramadan',
      filters: { goal: 'REPEAT_ORDERS', occasion: 'ramadan-eid-al-fitr' },
      sort: 'ends',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.marketing.seller-referrals',
    viewKey: 'marketing.seller-referral.view',
    shareKey: 'marketing.seller-referral.manage',
    payload: {
      v: 1,
      view: 'review',
      q: 'noor',
      filters: { reason: 'BANK_ACCOUNT_CHANGED,OWNER_UNKNOWN' },
      sort: 'reached',
      direction: 'asc',
    },
  },
  {
    listKey: 'admin.reporting.seller-tax',
    viewKey: 'reporting.tax-report-sellers.view',
    shareKey: 'sellers.saved-filter.share',
    payload: {
      v: 1,
      view: 'not-registered',
      q: 'noor',
      filters: { taxRecord: 'missing' },
      sort: 'tax',
      direction: 'desc',
    },
  },
  {
    listKey: 'admin.dashboard.seller-map-postcodes',
    viewKey: 'sellers.business-details.view',
    shareKey: 'sellers.saved-filter.share',
    payload: {
      v: 1,
      view: 'far',
      filters: { band: 'far', council: 'z-1' },
      sort: 'distance',
      direction: 'desc',
    },
  },
] as const;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const PAYLOAD = {
  v: 1,
  view: 'active',
  q: 'lamb',
  filters: { scope: 'SELLER' },
  sort: 'updated',
  direction: 'desc',
};
const NEW = { listKey: LIST, name: 'Lamb, active', visibility: 'me', payload: PAYLOAD };
const ORDERS = 'admin.ordering.orders';

it('maps the refusal codes of the saved-filter routes to their statuses', () => {
  expect(SAVED_FILTER_STATUS).toEqual({
    'validation.failed': 400,
    'saved-filter.not-found': 404,
    'saved-filter.name-taken': 409,
    'saved-filter.limit-reached': 409,
    'saved-filter.shared-limit-reached': 409,
    'access.unavailable': 503,
    'access.acting-as-refused': 403,
  });
});

describe('generic saved filters over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let store: MemorySavedFilterStore;
  const http = () => request(app.getHttpServer());
  const marketOf = (code: string): MarketContext => testMarketContext(code, PLATFORM_TENANT_ID);

  async function boot() {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(SAVED_FILTER_STORE)
          .useValue(store),
    }));
  }

  /** An active admin of the Market holding the seeded role `seedCode` (or a role of its own). */
  function seedAdmin(
    code: string,
    accountId: Id<'Account'>,
    label: string,
    role: string | Id<'Role'>,
    n: number,
  ) {
    const marketId = code as AccountState['marketId'];
    const roleId =
      typeof role === 'string' && role.startsWith('seed:')
        ? [...fakes.roles.values()].find(
            (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === role.slice(5),
          )!.id
        : (role as Id<'Role'>);
    fakes.seedAccount({
      id: accountId,
      marketId,
      population: 'admin',
      email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
      displayName: `Name ${label}`,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe000 + n),
      marketId,
      accountId,
      roleId,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  }

  async function seedRoles(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'filters-0001'), {});
  }

  async function seeded(code: string) {
    await seedRoles(code);
    fakes.seedRole({
      id: NO_KEY_ROLE,
      marketId: code as AccountState['marketId'],
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'No catalog key',
      permissionKeys: ['identity.admin-account.view'],
      version: 1,
      createdAt: START,
    });
    seedAdmin(code, VIEWER, 'viewer', 'seed:viewer', 1);
    seedAdmin(code, OTHER_VIEWER, 'viewer2', 'seed:viewer', 4);
    seedAdmin(code, MODERATOR, 'moderator', 'seed:catalogue-moderator', 5);
    seedAdmin(code, NO_KEY, 'nokey', NO_KEY_ROLE, 2);
    const viewKeys = [...new Set(PHASE3_LISTS.map((list) => list.viewKey))];
    const shareKeys = [...new Set(PHASE3_LISTS.map((list) => list.shareKey))];
    for (const [roleId, name, keys] of [
      [PHASE3_ROLE, 'Phase 3 lists', viewKeys],
      [PHASE3_SHARER_ROLE, 'Phase 3 lists, sharing', [...viewKeys, ...shareKeys]],
    ] as const) {
      fakes.seedRole({
        id: roleId,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name,
        permissionKeys: keys,
        version: 1,
        createdAt: START,
      });
    }
    seedAdmin(code, PHASE3, 'phase3', PHASE3_ROLE, 6);
    seedAdmin(code, PHASE3_SHARER, 'phase3sharer', PHASE3_SHARER_ROLE, 7);
    fakes.seedRole({
      id: PHASE4_ROLE,
      marketId: code as AccountState['marketId'],
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Phase 4 lists',
      permissionKeys: PHASE4_LISTS.map((list) => list.viewKey),
      version: 1,
      createdAt: START,
    });
    seedAdmin(code, PHASE4, 'phase4', PHASE4_ROLE, 12);
    fakes.seedRole({
      id: PHASE4_SHARER_ROLE,
      marketId: code as AccountState['marketId'],
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Phase 4 sharer',
      permissionKeys: [...new Set(PHASE4_LISTS.flatMap((list) => [list.viewKey, list.shareKey]))],
      version: 1,
      createdAt: START,
    });
    seedAdmin(code, PHASE4_SHARER, 'sharer', PHASE4_SHARER_ROLE, 13);
    fakes.seedRole({
      id: PHASE4_SHARE_ONLY_ROLE,
      marketId: code as AccountState['marketId'],
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Phase 4 shareonly',
      permissionKeys: [...new Set(PHASE4_LISTS.map((list) => list.shareKey))],
      version: 1,
      createdAt: START,
    });
    seedAdmin(code, PHASE4_SHARE_ONLY, 'shareonly', PHASE4_SHARE_ONLY_ROLE, 14);
  }

  function sessionOf(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        transport: 'cookie',
        lifetime: LIFETIME,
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
    method: 'get' | 'post' | 'put' | 'delete',
    code: string,
    path: string,
    session: Record<string, string> | null,
    withCsrf = true,
  ) =>
    http()
      [method](`/lists/admin/saved-filters${path}`)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        ...(session === null ? {} : { cookie: session.cookie! }),
        ...(session !== null && withCsrf ? { 'x-csrf-token': session['x-csrf-token']! } : {}),
      });

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    store = new MemorySavedFilterStore();
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the routes and their error codes in OpenAPI', async () => {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info', API_DOCS_ENABLED: 'true' },
      panelOrigins: true,
      override: (builder) => fakes.override(builder).overrideProvider(CLOCK).useValue(clock),
    }));
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    const base = document.paths['/lists/admin/saved-filters'];
    const order = document.paths['/lists/admin/saved-filters/order'];
    const one = document.paths['/lists/admin/saved-filters/{id}'];
    for (const status of ['200', '400', '401', '403', '503'])
      expect(base?.get?.responses).toHaveProperty(status);
    for (const status of ['201', '400', '401', '403', '409', '415', '503'])
      expect(base?.post?.responses).toHaveProperty(status);
    for (const status of ['200', '400', '401', '403', '415', '503'])
      expect(order?.put?.responses).toHaveProperty(status);
    for (const status of ['200', '400', '401', '403', '404', '409', '415', '503'])
      expect(one?.put?.responses).toHaveProperty(status);
    for (const status of ['200', '401', '403', '404', '503'])
      expect(one?.delete?.responses).toHaveProperty(status);
  }, 30_000);

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('answers 401 without a session and 403 without the list view key, on every route', async () => {
      await boot();
      await seeded(code);
      const blind = sessionOf(code, NO_KEY, 2);
      const one = `/${id<'SavedFilter'>(0xd001)}`;

      for (const [method, path, body] of [
        ['get', `?listKey=${LIST}`, undefined],
        ['post', '', NEW],
        ['put', '/order', { listKey: LIST, ids: [] }],
        ['put', one, { listKey: LIST, name: 'X', visibility: 'me' }],
        ['delete', `${one}?listKey=${LIST}`, undefined],
      ] as const) {
        expect((await call(method, code, path, null).send(body)).status).toBe(401);
        expect((await call(method, code, path, blind).send(body)).status).toBe(403);
      }
      expect(store.rows.size).toBe(0);
    });

    it('refuses every write without the CSRF token', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code, VIEWER, 1);
      const one = `/${id<'SavedFilter'>(0xd001)}`;

      for (const [method, path, body] of [
        ['post', '', NEW],
        ['put', '/order', { listKey: LIST, ids: [] }],
        ['put', one, { listKey: LIST, name: 'X', visibility: 'me' }],
        ['delete', `${one}?listKey=${LIST}`, undefined],
      ] as const) {
        expect((await call(method, code, path, session, false).send(body)).status).toBe(403);
      }
      expect(store.rows.size).toBe(0);
    });

    it('saves, lists, reorders and deletes a private filter', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code, VIEWER, 1);

      const first = await call('post', code, '', session).send(NEW);
      const second = await call('post', code, '', session).send({ ...NEW, name: 'Second' });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);

      const reordered = await call('put', code, '/order', session).send({
        listKey: LIST,
        ids: [idOf(second), idOf(first)],
      });
      const listed = await call('get', code, `?listKey=${LIST}`, session);
      const removed = await call('delete', code, `/${idOf(first)}?listKey=${LIST}`, session);

      expect(reordered.status).toBe(200);
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect((listed.body as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
        idOf(second),
        idOf(first),
      ]);
      expect(removed.status).toBe(200);
      expect(store.rows.size).toBe(1);
    });

    it('refuses a reorder that leaves out one of the caller own filters', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code, VIEWER, 1);
      const first = await call('post', code, '', session).send(NEW);
      await call('post', code, '', session).send({ ...NEW, name: 'Second' });

      const refused = await call('put', code, '/order', session).send({
        listKey: LIST,
        ids: [idOf(first)],
      });

      expect(refused.status).toBe(400);
    });

    it('refuses "everyone" to a Viewer and accepts it from the Moderator', async () => {
      await boot();
      await seeded(code);

      const refused = await call('post', code, '', sessionOf(code, VIEWER, 1)).send({
        ...NEW,
        visibility: 'everyone',
      });
      const accepted = await call('post', code, '', sessionOf(code, MODERATOR, 3)).send({
        ...NEW,
        visibility: 'everyone',
      });

      expect(refused.status).toBe(403);
      expect(accepted.status).toBe(201);
    });

    it('keeps one list apart from another: a catalog Viewer cannot use the orders list, and an unknown list is a 400', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code, VIEWER, 1);
      const created = await call('post', code, '', session).send(NEW);

      const unknown = await call('post', code, '', session).send({
        ...NEW,
        listKey: 'admin.catalog.nothing',
      });
      const sellerList = await call('post', code, '', session).send({
        ...NEW,
        listKey: 'seller.catalog.products',
      });
      const wrongList = await call('delete', code, `/${idOf(created)}?listKey=${ORDERS}`, session);

      expect(unknown.status).toBe(400);
      expect(sellerList.status).toBe(400);
      expect([403, 404]).toContain(wrongList.status);
      expect(store.rows.size).toBe(1);
    });

    it.each([
      [
        'admin.ordering.shipments',
        {
          v: 1,
          tab: 'attention',
          filters: { deliveryMethod: 'pickup', attention: 'no-carrier', paid: 'last-7-days' },
          sort: 'paid',
          direction: 'desc',
        },
        { v: 1, filters: { shipped: '2026-11-01' } },
        'payload.filters.shipped',
      ],
      [
        'admin.ordering.delivery-costs',
        {
          v: 1,
          tab: 'cost-over-cap',
          filters: { deliveryMethod: 'instant', fleet: 'zoom2u', paid: 'last-7-days' },
          sort: 'margin',
          direction: 'desc',
        },
        { v: 1, filters: { paid: '2026-11-01' } },
        'payload.filters.paid',
      ],
      [
        'admin.ordering.refunds',
        {
          v: 1,
          tab: 'pending',
          filters: { reason: 'damaged', lossBearer: 'seller', requested: 'this-month' },
          sort: 'amount',
          direction: 'asc',
        },
        { v: 1, q: 'refund text' },
        'payload.q',
      ],
      [
        'admin.ordering.documents',
        { v: 1, tab: 'credit-note', filters: { issued: 'last-month' }, sort: 'issued' },
        { v: 2 },
        'payload.v',
      ],
    ] as const)(
      'gives the Sales list %s saved filters: create, list, reorder, update, delete, and a 400 for a bad payload',
      async (listKey, payload, badPayload, badPath) => {
        await boot();
        await seeded(code);
        const session = sessionOf(code, VIEWER, 1);
        const body = { listKey, name: 'Mine', visibility: 'me', payload };

        const first = await call('post', code, '', session).send(body);
        const second = await call('post', code, '', session).send({
          ...body,
          name: 'Second',
          payload: { v: 1 },
        });
        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect((first.body as { payload: unknown }).payload).toEqual(payload);

        const reordered = await call('put', code, '/order', session).send({
          listKey,
          ids: [idOf(second), idOf(first)],
        });
        const updated = await call('put', code, `/${idOf(first)}`, session).send({
          listKey,
          name: 'Renamed',
          visibility: 'me',
        });
        const listed = await call('get', code, `?listKey=${listKey}`, session);

        expect(reordered.status).toBe(200);
        expect(updated.status).toBe(200);
        expect(listed.status).toBe(200);
        const items = (listed.body as { items: { id: string; name: string; payload: unknown }[] })
          .items;
        expect(items.map((i) => [i.id, i.name])).toEqual([
          [idOf(second), 'Second'],
          [idOf(first), 'Renamed'],
        ]);
        expect(items[1]!.payload).toEqual(payload);

        const shared = await call('post', code, '', session).send({
          ...body,
          name: 'For all',
          visibility: 'everyone',
        });
        expect(shared.status).toBe(403);

        const invalid = await call('post', code, '', session).send({
          ...body,
          name: 'Bad',
          payload: badPayload,
        });
        expect(invalid.status).toBe(400);
        expect(invalid.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: badPath }] },
        });

        const removed = await call('delete', code, `/${idOf(first)}?listKey=${listKey}`, session);
        expect(removed.status).toBe(200);
        expect(store.rows.size).toBe(1);
        const left = await call('get', code, `?listKey=${listKey}`, session);
        expect((left.body as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
          idOf(second),
        ]);
      },
    );

    it('gives each phase 3 certification and sellers list saved filters behind its view and share keys', async () => {
      await boot();
      await seeded(code);
      const holder = sessionOf(code, PHASE3, 6);
      const sharer = sessionOf(code, PHASE3_SHARER, 7);
      const blind = sessionOf(code, NO_KEY, 2);

      for (const list of PHASE3_LISTS) {
        const body = {
          listKey: list.listKey,
          name: 'Mine',
          visibility: 'me',
          payload: list.payload,
        };
        const created = await call('post', code, '', holder).send(body);
        expect([list.listKey, created.status]).toEqual([list.listKey, 201]);
        expect((created.body as { payload: unknown }).payload).toEqual(list.payload);

        const listed = await call('get', code, `?listKey=${list.listKey}`, holder);
        expect((listed.body as { items: unknown[]; canShare: boolean }).items).toHaveLength(1);

        const invalid = await call('post', code, '', holder).send({
          ...body,
          name: 'Bad',
          payload: list.bad,
        });
        expect([list.listKey, invalid.status]).toEqual([list.listKey, 400]);
        expect(invalid.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: list.badPath }] },
        });

        // The view key alone never shares; the module's share key does.
        const refused = await call('post', code, '', holder).send({
          ...body,
          name: 'Ours',
          visibility: 'everyone',
        });
        expect([list.listKey, refused.status]).toEqual([list.listKey, 403]);
        const shared = await call('post', code, '', sharer).send({
          ...body,
          name: 'Ours',
          visibility: 'everyone',
        });
        expect([list.listKey, shared.status]).toEqual([list.listKey, 201]);
        const seen = await call('get', code, `?listKey=${list.listKey}`, holder);
        expect(
          (seen.body as { items: { name: string }[] }).items.map((item) => item.name).sort(),
        ).toEqual(['Mine', 'Ours']);

        expect((await call('post', code, '', blind).send(body)).status).toBe(403);
        expect((await call('get', code, `?listKey=${list.listKey}`, blind)).status).toBe(403);
      }
      expect(store.rows.size).toBe(PHASE3_LISTS.length * 2);
    });

    it('keeps a filter shared on a phase 3 list under its own keys: no edit or delete without the share key, none at all without the view key', async () => {
      await boot();
      await seeded(code);
      const holder = sessionOf(code, PHASE3, 6);
      const sharer = sessionOf(code, PHASE3_SHARER, 7);
      const blind = sessionOf(code, NO_KEY, 2);

      for (const list of PHASE3_LISTS) {
        const shared = await call('post', code, '', sharer).send({
          listKey: list.listKey,
          name: 'Ours',
          visibility: 'everyone',
          payload: list.payload,
        });
        expect([list.listKey, shared.status]).toEqual([list.listKey, 201]);
        const sharedId = idOf(shared);

        // A holder of the view key alone can use the filter but not change or remove it.
        const edited = await call('put', code, `/${sharedId}`, holder).send({
          listKey: list.listKey,
          name: 'Taken over',
          visibility: 'me',
        });
        expect([list.listKey, [403, 404].includes(edited.status)]).toEqual([list.listKey, true]);
        const removed = await call('delete', code, `/${sharedId}?listKey=${list.listKey}`, holder);
        expect([list.listKey, [403, 404].includes(removed.status)]).toEqual([list.listKey, true]);
        const still = await call('get', code, `?listKey=${list.listKey}`, holder);
        expect(
          (still.body as { items: { id: string; name: string }[] }).items.map((i) => [
            i.id,
            i.name,
          ]),
        ).toEqual([[sharedId, 'Ours']]);

        // Without the view key, none of the writes get through either.
        expect(
          (
            await call('put', code, `/${sharedId}`, blind).send({
              listKey: list.listKey,
              name: 'Nope',
              visibility: 'me',
            })
          ).status,
        ).toBe(403);
        expect(
          (await call('delete', code, `/${sharedId}?listKey=${list.listKey}`, blind)).status,
        ).toBe(403);
        expect(
          (await call('put', code, '/order', blind).send({ listKey: list.listKey, ids: [] }))
            .status,
        ).toBe(403);

        // The share key manages it: rename, then remove.
        const renamed = await call('put', code, `/${sharedId}`, sharer).send({
          listKey: list.listKey,
          name: 'Renamed',
          visibility: 'everyone',
        });
        expect([list.listKey, renamed.status]).toEqual([list.listKey, 200]);
        const gone = await call('delete', code, `/${sharedId}?listKey=${list.listKey}`, sharer);
        expect([list.listKey, gone.status]).toEqual([list.listKey, 200]);
      }
      expect(store.rows.size).toBe(0);
    });

    it('does not let one module share key share on the other module lists', async () => {
      await boot();
      await seeded(code);
      const viewKeys = [...new Set(PHASE3_LISTS.map((list) => list.viewKey))];
      const roleWith = (n: number, keys: readonly string[]) => {
        const roleId = id<'Role'>(0xc200 + n);
        fakes.seedRole({
          id: roleId,
          marketId: code as AccountState['marketId'],
          scope: 'platform',
          kind: 'custom',
          seedCode: null,
          seedVersion: null,
          sellerId: null,
          name: `One module share key ${n}`,
          permissionKeys: [...keys],
          version: 1,
          createdAt: START,
        });
        return roleId;
      };
      const CERT_SHARER = id<'Account'>(0xa020);
      const SELLERS_SHARER = id<'Account'>(0xa021);
      seedAdmin(
        code,
        CERT_SHARER,
        'certsharer',
        roleWith(1, [...viewKeys, 'certification.saved-filter.share']),
        20,
      );
      seedAdmin(
        code,
        SELLERS_SHARER,
        'sellerssharer',
        roleWith(2, [...viewKeys, 'sellers.saved-filter.share']),
        21,
      );
      const certSharer = sessionOf(code, CERT_SHARER, 20);
      const sellersSharer = sessionOf(code, SELLERS_SHARER, 21);

      for (const list of PHASE3_LISTS) {
        const own = list.shareKey.startsWith('certification.') ? certSharer : sellersSharer;
        const other = list.shareKey.startsWith('certification.') ? sellersSharer : certSharer;
        const body = {
          listKey: list.listKey,
          name: 'Ours',
          visibility: 'everyone',
          payload: list.payload,
        };
        const refused = await call('post', code, '', other).send(body);
        expect([list.listKey, refused.status]).toEqual([list.listKey, 403]);
        const allowed = await call('post', code, '', own).send(body);
        expect([list.listKey, allowed.status]).toEqual([list.listKey, 201]);
      }
      expect(store.rows.size).toBe(PHASE3_LISTS.length);
    });

    it('accepts each phase 4 list with its view key, and refuses it without the key', async () => {
      await boot();
      await seeded(code);
      const holder = sessionOf(code, PHASE4, 12);
      const blind = sessionOf(code, NO_KEY, 2);

      for (const list of PHASE4_LISTS) {
        const body = {
          listKey: list.listKey,
          name: 'Mine',
          visibility: 'me',
          payload: list.payload,
        };
        const created = await call('post', code, '', holder).send(body);
        const listed = await call('get', code, `?listKey=${list.listKey}`, holder);
        const unknownKey = await call('post', code, '', holder).send({
          ...body,
          payload: { ...list.payload, page: 2 },
        });
        const shared = await call('post', code, '', holder).send({
          ...body,
          name: 'Ours',
          visibility: 'everyone',
        });

        expect([list.listKey, created.status]).toEqual([list.listKey, 201]);
        expect((created.body as { payload: unknown }).payload).toEqual(list.payload);
        expect((listed.body as { items: unknown[] }).items).toHaveLength(1);
        expect([list.listKey, unknownKey.status]).toEqual([list.listKey, 400]);
        // The holder has the view key only, not the module's share key.
        expect([list.listKey, shared.status]).toEqual([list.listKey, 403]);
        expect((await call('post', code, '', blind).send(body)).status).toBe(403);
        expect((await call('get', code, `?listKey=${list.listKey}`, blind)).status).toBe(403);
      }
      expect(store.rows.size).toBe(PHASE4_LISTS.length);
    });

    it('shares a phase 4 filter with the view and the module share key, never with the share key alone', async () => {
      await boot();
      await seeded(code);
      const sharer = sessionOf(code, PHASE4_SHARER, 13);
      const shareOnly = sessionOf(code, PHASE4_SHARE_ONLY, 14);

      for (const list of PHASE4_LISTS) {
        const body = {
          listKey: list.listKey,
          name: 'Ours',
          visibility: 'everyone',
          payload: list.payload,
        };
        const before = fakes.audits.filter((a) => a.action === 'lists.saved-filter.shared').length;
        const shared = await call('post', code, '', sharer).send(body);
        const refused = await call('post', code, '', shareOnly).send(body);
        const refusedPrivate = await call('post', code, '', shareOnly).send({
          ...body,
          visibility: 'me',
        });
        const refusedList = await call('get', code, `?listKey=${list.listKey}`, shareOnly);
        const audits = fakes.audits.filter((a) => a.action === 'lists.saved-filter.shared');

        expect([list.listKey, shared.status]).toEqual([list.listKey, 201]);
        expect(audits).toHaveLength(before + 1);
        expect(audits.at(-1)).toMatchObject({
          marketId: code,
          after: { listKey: list.listKey, visibility: 'everyone' },
        });
        expect([list.listKey, refused.status]).toEqual([list.listKey, 403]);
        expect([list.listKey, refusedPrivate.status]).toEqual([list.listKey, 403]);
        expect([list.listKey, refusedList.status]).toEqual([list.listKey, 403]);
      }
      expect(store.rows.size).toBe(PHASE4_LISTS.length);
    });

    it('gives the review queue of promotions saved filters: who manages promotions saves and shares', async () => {
      await boot();
      await seeded(code);
      const roleId = id<'Role'>(0xc180);
      fakes.seedRole({
        id: roleId,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Promotions manager',
        permissionKeys: ['promotions.promotion.manage'],
        version: 1,
        createdAt: START,
      });
      const manager = id<'Account'>(0xa080);
      seedAdmin(code, manager, 'promotions', roleId, 80);
      const body = {
        listKey: 'admin.promotions.reviews',
        name: 'New shops',
        visibility: 'everyone',
        payload: {
          v: 1,
          view: 'open',
          q: 'eid',
          filters: { reason: 'NEW_SELLER,HIGH_DISCOUNT', type: 'SELLER_SALE' },
          sort: 'opened',
          direction: 'asc',
        },
      };
      const saved = await call('post', code, '', sessionOf(code, manager, 80)).send(body);
      expect(saved.status).toBe(201);
      expect((saved.body as { payload: unknown }).payload).toEqual(body.payload);
      // The free-delivery amounts by area and by seller are the same manager's.
      const amounts = { name: 'Own', visibility: 'everyone' };
      const payload = { v: 1, view: 'own', sort: 'amount', direction: 'desc' };
      for (const [listKey, filters] of [
        ['admin.promotions.free-delivery-areas', { region: 'QLD', delivers: 'yes' }],
        ['admin.promotions.free-delivery-sellers', { amountTo: '9900' }],
      ] as const) {
        const list = { ...amounts, listKey, payload: { ...payload, filters } };
        const kept = await call('post', code, '', sessionOf(code, manager, 80)).send(list);
        expect(kept.status).toBe(201);
      }
      // A viewer of promotions does not see the queue, so it has no filters of it either.
      const viewer = sessionOf(code, PHASE4, 12);
      expect((await call('post', code, '', viewer).send(body)).status).toBe(403);
      expect((await call('get', code, `?listKey=${body.listKey}`, viewer)).status).toBe(403);
    });

    it('gives the System requests queue saved filters: its view key to save, its share key to share', async () => {
      await boot();
      await seeded(code);
      const roleWith = (n: number, keys: readonly string[]) => {
        const roleId = id<'Role'>(0xc100 + n);
        fakes.seedRole({
          id: roleId,
          marketId: code as AccountState['marketId'],
          scope: 'platform',
          kind: 'custom',
          seedCode: null,
          seedVersion: null,
          sellerId: null,
          name: `System requests ${n}`,
          permissionKeys: [...keys],
          version: 1,
          createdAt: START,
        });
        return roleId;
      };
      const QUEUE_VIEWER = id<'Account'>(0xa010);
      const QUEUE_SHARER = id<'Account'>(0xa011);
      seedAdmin(code, QUEUE_VIEWER, 'queue', roleWith(1, ['system-requests.request.view']), 10);
      seedAdmin(
        code,
        QUEUE_SHARER,
        'queue-share',
        roleWith(2, ['system-requests.request.view', 'system-requests.saved-filter.share']),
        11,
      );
      const listKey = 'admin.system-requests.requests';
      const payload = {
        v: 1,
        view: 'all-open',
        filters: { area: ['money', 'people'], risk: ['high'], overdue: true },
        sort: 'due',
        direction: 'asc',
      };
      const body = { listKey, name: 'Urgent money', visibility: 'me', payload };

      // The catalog Viewer does not see the queue, so it has no saved filters of it either.
      const outsider = await call('get', code, `?listKey=${listKey}`, sessionOf(code, VIEWER, 1));
      expect(outsider.status).toBe(403);

      const viewer = sessionOf(code, QUEUE_VIEWER, 10);
      const created = await call('post', code, '', viewer).send(body);
      expect(created.status).toBe(201);
      // Canonical form: the areas in the vocabulary's order.
      expect((created.body as { payload: unknown }).payload).toEqual({
        ...payload,
        filters: { area: ['people', 'money'], risk: ['high'], overdue: true },
      });
      const listed = await call('get', code, `?listKey=${listKey}`, viewer);
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ canShare: false, items: [{ name: 'Urgent money' }] });
      const shareRefused = await call('post', code, '', viewer).send({
        ...body,
        name: 'For all',
        visibility: 'everyone',
      });
      expect(shareRefused.status).toBe(403);
      const badPayload = await call('post', code, '', viewer).send({
        ...body,
        name: 'Search',
        payload: { v: 1, view: 'all', q: 'SR-1' },
      });
      expect(badPayload.status).toBe(400);
      expect(badPayload.body).toMatchObject({ details: { fields: [{ path: 'payload.q' }] } });

      const sharer = sessionOf(code, QUEUE_SHARER, 11);
      const shared = await call('post', code, '', sharer).send({
        ...body,
        name: 'For all',
        visibility: 'everyone',
      });
      expect(shared.status).toBe(201);
      const seenByViewer = await call('get', code, `?listKey=${listKey}`, viewer);
      expect(
        (seenByViewer.body as { items: { name: string }[] }).items.map((i) => i.name).sort(),
      ).toEqual(['For all', 'Urgent money']);
    });

    it('never shows a Market the filters of another', async () => {
      await boot();
      await seeded(code);
      const mine = await call('post', code, '', sessionOf(code, MODERATOR, 3)).send({
        ...NEW,
        visibility: 'everyone',
      });
      expect(mine.status).toBe(201);
      const otherCode = TEST_MARKETS.find((m) => m !== code)!;
      await seeded(otherCode);

      const listed = await call(
        'get',
        otherCode,
        `?listKey=${LIST}`,
        sessionOf(otherCode, VIEWER, 1),
      );

      expect(listed.status).toBe(200);
      expect((listed.body as { items: unknown[] }).items).toEqual([]);
    });
  });
});
