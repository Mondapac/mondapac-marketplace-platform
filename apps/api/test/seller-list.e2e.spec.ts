import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { TAX_CHECK_READER } from '../src/modules/sellers/application/ports/tax-check.reader';
import type { OpenTaxCheck } from '../src/modules/sellers/domain/tax-check';
import {
  SELLER_ACCESS_READER,
  type SellerAccessReader,
} from '../src/modules/sellers/application/ports/seller-access-reader';
import {
  SELLER_ACCOUNT_DIRECTORY,
  type SellerAccountDirectory,
  type SellerAccountEntry,
} from '../src/modules/sellers/application/ports/seller-account-directory';
import {
  SELLER_LIST_REPOSITORY,
  type ListCounts,
  type ListedSeller,
  type SellerListRepository,
} from '../src/modules/sellers/application/ports/seller-list.repository';
import {
  SELLER_HEALTH_STORE,
  type SellerHealthSummary,
} from '../src/modules/sellers/application/ports/seller-health.store';
import type { AccessState } from '../src/modules/sellers/domain/seller-status';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin seller list over HTTP (sellers design 6.2, 7.8; slice 6): `POST /sellers/admin/list`
// with the real guards, controller, gate and use case on both Market fixtures. Identity's
// database ports are in-memory fakes; the list's own store and the access reader are recording
// stubs (their SQL is test/db/seller-list.db-spec.ts). Admin sessions are seeded into the fake
// store as in the admin team list spec.

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xb000 + n)}`);
const sellerId = (n: number) => id<'Seller'>(`01990000-0000-7000-8000-${n12(0xc000 + n)}`);
const ROOT = accountId(1);
const VIEWER = accountId(2);
const CUSTOMER = accountId(3);
const SUPPORT = accountId(4);
const LISTER = accountId(5);
const CANARY = 'canary-search-term';

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

const emptyCounts: ListCounts = {
  awaitingReview: { onboarding: 0, identityChange: 0 },
  changesNeeded: 0,
  incomplete: 0,
  all: 0,
};

/** Rows per Market; records what the use case asked for. */
class StubList implements SellerListRepository {
  rows = new Map<string, ListedSeller[]>();
  queries: { tab: string; marketId: string; take: number; onlyIds: unknown }[] = [];

  private page(tab: string, market: MarketContext, take: number, onlyIds: unknown) {
    this.queries.push({ tab, marketId: market.marketId, take, onlyIds });
    return Promise.resolve((this.rows.get(market.marketId) ?? []).slice(0, take));
  }
  awaitingReview(market: MarketContext, query: { take: number; onlyIds: unknown }) {
    return this.page('awaiting-review', market, query.take, query.onlyIds);
  }
  changesNeeded(market: MarketContext, query: { take: number; onlyIds: unknown }) {
    return this.page('changes-needed', market, query.take, query.onlyIds);
  }
  incomplete(market: MarketContext, query: { take: number; onlyIds: unknown }) {
    return this.page('incomplete', market, query.take, query.onlyIds);
  }
  all(market: MarketContext, query: { take: number; onlyIds: unknown }) {
    return this.page('all', market, query.take, query.onlyIds);
  }
  counts() {
    return Promise.resolve(emptyCounts);
  }
  countMatching(market: MarketContext) {
    return Promise.resolve((this.rows.get(market.marketId) ?? []).length);
  }
  overflow = false;
  searchCandidates() {
    return Promise.resolve({ ids: this.overflow ? [] : [sellerId(1)], overflow: this.overflow });
  }
}

class StubAccess implements SellerAccessReader {
  calls: (readonly Id<'Seller'>[])[] = [];
  state: AccessState = 'pending';
  failing = false;
  unknown = false;
  accessOf(): Promise<AccessState | null> {
    return Promise.resolve(this.state);
  }
  reapplyLimitReachedOf() {
    return Promise.resolve(false);
  }
  reapply(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  accessOfMany(_context: CallContext, ids: readonly Id<'Seller'>[]) {
    this.calls.push(ids);
    if (this.failing) return Promise.reject(new Error('identity down'));
    if (this.unknown) return Promise.resolve(new Map<Id<'Seller'>, AccessState>());
    return Promise.resolve(
      new Map(ids.map((one): [Id<'Seller'>, AccessState] => [one, this.state])),
    );
  }
}

/** The latest health of listed sellers: summaries by seller id; the Market is not part of the key. */
class StubHealth {
  summaries = new Map<string, SellerHealthSummary>();
  failing = false;
  calls = 0;
  latest(_market: MarketContext, ids: readonly Id<'Seller'>[]) {
    this.calls += 1;
    if (this.failing) return Promise.reject(new Error('health down'));
    return Promise.resolve(
      new Map(
        ids.flatMap((one) =>
          this.summaries.has(one) ? [[one, this.summaries.get(one)!] as const] : [],
        ),
      ),
    );
  }
}

const OWNER = { displayName: 'Canary Owner Wombat', email: 'canary-owner-wombat@example.com' };

/** `identity`'s admin read over the stub access: state from `access`, one owner for seller 1. */
class StubDirectory implements SellerAccountDirectory {
  idCalls: { state: AccessState | null; limit: number }[] = [];
  constructor(private readonly access: StubAccess) {}
  async accountsOf(context: CallContext, ids: readonly Id<'Seller'>[]) {
    const states = await this.access.accessOfMany(context, ids);
    return new Map(
      [...states].map(([one, state]): [Id<'Seller'>, SellerAccountEntry] => [
        one,
        { state, reapplyLimitReached: false, owner: one === sellerId(1) ? OWNER : null },
      ]),
    );
  }
  idsByState(
    _context: CallContext,
    query: {
      state: AccessState | null;
      before: Id<'Seller'> | null;
      limit: number;
      reapplyLimitReached: boolean | null;
    },
  ) {
    this.idCalls.push({ state: query.state, limit: query.limit });
    if (this.access.failing) return Promise.reject(new Error('identity down'));
    return Promise.resolve({
      sellerIds: query.state === this.access.state ? [sellerId(2), sellerId(1)] : [],
      next: null,
      counts: { pending: 0, approved: 2, rejected: 0, suspended: 0 },
      rejectedLimitReached: 0,
    });
  }
}

const row = (n: number): ListedSeller => ({
  sellerId: sellerId(n),
  origin: 'self',
  storeName: `Shop ${n}`,
  heldSlug: null,
  draftSlug: `shop-${n}`,
  serviceAreaCode: 'open',
  operatingTimezone: 'Australia/Brisbane',
  draftComplete: true,
  hasApprovedRevision: false,
  changesRequested: false,
  hasAddress: true,
  createdAt: START,
  lastChangedAt: START,
  pending: {
    revisionId: id<'BusinessFileRevision'>(`01990000-0000-7000-8000-${n12(0xd000 + n)}`),
    kind: 'onboarding',
    revisionNo: 1,
    submittedAt: START,
    reviewDueAt: START.add({ hours: 48 }),
  },
});

describe('admin seller list over HTTP (integration, slice 6)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  const list = new StubList();
  const access = new StubAccess();
  const directory = new StubDirectory(access);
  const health = new StubHealth();
  /** The business number of the first seller is not active; its SQL is in sellers-tax-registration.db-spec.ts. */
  const taxChecks = {
    openChecks: (): Promise<readonly OpenTaxCheck[]> =>
      Promise.resolve([
        {
          sellerId: sellerId(1),
          problem: 'not-active',
          registered: true,
          registerSays: null,
          since: START,
          settleBy: null,
        },
      ]),
  };
  const http = () => request(app.getHttpServer());

  async function boot(env: Record<string, string> = {}) {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info', ...env },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(SELLER_LIST_REPOSITORY)
          .useValue(list)
          .overrideProvider(SELLER_ACCESS_READER)
          .useValue(access)
          .overrideProvider(SELLER_ACCOUNT_DIRECTORY)
          .useValue(directory)
          .overrideProvider(SELLER_HEALTH_STORE)
          .useValue(health)
          .overrideProvider(TAX_CHECK_READER)
          .useValue(taxChecks),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'list-0001'), {});
    const marketId = code as AccountState['marketId'];
    const account = (n: number, idOf: Id<'Account'>, population: AccountState['population']) =>
      fakes.seedAccount({
        id: idOf,
        marketId,
        population,
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: population === 'customer' ? null : `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    const admin = (n: number, idOf: Id<'Account'>, seedCode: string) => {
      account(n, idOf, 'admin');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    // A custom platform role with the list key alone (no identity.seller-access.view).
    const customRole = id<'Role'>(`01990000-0000-7000-8000-${n12(0xe100)}`);
    fakes.seedRole({
      id: customRole,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      permissionKeys: ['sellers.seller.view'],
      version: 1,
      createdAt: START,
    });
    account(5, LISTER, 'admin');
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + 5)}`),
      marketId,
      accountId: LISTER,
      roleId: customRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    admin(1, ROOT, 'platform-administrator');
    admin(2, VIEWER, 'viewer');
    // An admin whose role lacks the list key: a custom platform role with another view key.
    const noListRole = id<'Role'>(`01990000-0000-7000-8000-${n12(0xe100 + 1)}`);
    fakes.seedRole({
      id: noListRole,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      permissionKeys: ['identity.customer-account.view'],
      version: 1,
      createdAt: START,
    });
    account(4, SUPPORT, 'admin');
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + 4)}`),
      marketId,
      accountId: SUPPORT,
      roleId: noListRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    account(3, CUSTOMER, 'customer');
  }

  function sessionHeaders(
    code: string,
    account: Id<'Account'>,
    n: number,
    population: 'admin' | 'customer' = 'admin',
  ) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(`01990000-0000-7000-8000-${n12(0xf200 + n)}`),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population,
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

  const post = (
    code: string,
    headers: Record<string, string> | null,
    body: unknown = {},
    { csrf = true } = {},
  ) => {
    const call = http()
      .post('/sellers/admin/list')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
    if (headers === null) return call.send(body as object);
    const { 'x-csrf-token': token, cookie } = headers;
    return call
      .set('cookie', cookie!)
      .set(csrf ? { 'x-csrf-token': token! } : {})
      .send(body as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    list.rows = new Map();
    list.queries = [];
    access.calls = [];
    directory.idCalls = [];
    access.failing = false;
    access.unknown = false;
    list.overflow = false;
    access.state = 'pending';
    health.summaries = new Map();
    health.failing = false;
    health.calls = 0;
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the route, its body and the row shape in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });

    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, { post?: { requestBody?: unknown } }>;
      components: { schemas: Record<string, unknown> };
    };

    expect(document.paths['/sellers/admin/list']?.post?.requestBody).toBeDefined();
    const schemas = document.components.schemas as Record<
      string,
      { properties?: Record<string, { enum?: string[]; description?: string }> }
    >;
    // The status column: `hidden` is a documented value; the identity state tabs are served
    // (slice 6b), and so is not-approved (slice 7b).
    expect(schemas.SellerListRowView?.properties?.status?.enum).toContain('hidden');
    expect(schemas.SellerListRequest?.properties?.tab?.enum).toEqual(
      expect.arrayContaining(['changes-needed', 'not-approved', 'approved', 'suspended']),
    );
    expect(schemas.SellerListRequest?.properties?.tab?.description).toContain('not-approved');
    for (const schema of [
      'SellerListRequest',
      'SellerListBody',
      'SellerListRowView',
      'SellerListHealthView',
      'SellerListOwnerView',
      'SellerListStateCounts',
    ]) {
      expect(document.components.schemas).toHaveProperty([schema]);
    }
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('lists the market sellers for an administrator: clear fields, no-store, one identity call', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1), row(2)]);
      const other = TEST_MARKETS.find((m) => m !== code)!;
      list.rows.set(other, [row(9)]);

      const listed = await post(code, sessionHeaders(code, ROOT, 1), { limit: 10 });

      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      const body = listed.body as { tab: string; items: Record<string, unknown>[]; next: unknown };
      expect(body.tab).toBe('awaiting-review');
      expect(body.next).toBeNull();
      expect(body.items.map((item) => item.sellerId)).toEqual([sellerId(1), sellerId(2)]);
      expect(body.items[0]).toEqual({
        sellerId: sellerId(1),
        storeName: 'Shop 1',
        slug: 'shop-1',
        status: 'awaiting-review',
        owner: OWNER,
        origin: 'self',
        kind: 'onboarding',
        submittedAt: START.toString(),
        reviewDueAt: START.add({ hours: 48 }).toString(),
        answerLate: false,
        serviceAreaCode: 'open',
        // 'open' is no area of the test Market configuration: no name, never a guess.
        serviceAreaName: null,
        mainActivityId: null,
        mayApplyAgain: null,
        activityCount: 0,
        timezone: 'Australia/Brisbane',
        createdAt: START.toString(),
        lastChangedAt: START.toString(),
        health: null,
      });
      expect(list.queries.map((q) => q.marketId)).toEqual([code]);
      expect(access.calls).toEqual([[sellerId(1), sellerId(2)]]);
      expect((listed.body as { stateCounts: unknown }).stateCounts).toEqual({
        notApproved: 0,
        approved: 2,
        suspended: 0,
      });
      // The owner's name and address go into the answer only, never into a log line.
      expect(JSON.stringify(logLines)).not.toMatch(/wombat/i);
    });

    it('adds the latest health to each row, in one read, and still lists when the health store fails', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1), row(2)]);
      health.summaries.set(sellerId(1), {
        day: Temporal.PlainDate.from('2026-10-09'),
        kind: 'scored',
        band: 'unhealthy',
        score: 20,
        lowestMetric: 'late-ready',
      });

      const listed = await post(code, sessionHeaders(code, ROOT, 31), {});
      health.failing = true;
      const degraded = await post(code, sessionHeaders(code, ROOT, 32), {});

      const items = (listed.body as { items: { sellerId: string; health: unknown }[] }).items;
      expect(items.map((item) => [item.sellerId, item.health])).toEqual([
        [
          sellerId(1),
          {
            day: '2026-10-09',
            kind: 'scored',
            band: 'unhealthy',
            score: 20,
            lowestMetric: 'late-ready',
          },
        ],
        [sellerId(2), null],
      ]);
      expect((listed.body as { healthUnavailable: boolean }).healthUnavailable).toBe(false);
      expect(health.calls).toBe(2);
      expect(degraded.status).toBe(200);
      expect((degraded.body as { healthUnavailable: boolean }).healthUnavailable).toBe(true);
      expect(
        (degraded.body as { items: { health: unknown }[] }).items.map((i) => i.health),
      ).toEqual([null, null]);
    });

    it('serves an identity state tab newest first to an admin holding identity.seller-access.view, and refuses the list key alone', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1), row(2)]);
      access.state = 'approved';

      const listed = await post(code, sessionHeaders(code, ROOT, 21), { tab: 'approved' });
      const lister = await post(code, sessionHeaders(code, LISTER, 22), { tab: 'approved' });
      const search = await post(code, sessionHeaders(code, ROOT, 23), {
        tab: 'approved',
        search: 'shop',
      });

      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      const body = listed.body as { items: { sellerId: string; owner: unknown }[] };
      expect(body.items.map((item) => [item.sellerId, item.owner])).toEqual([
        [sellerId(2), null],
        [sellerId(1), OWNER],
      ]);
      expect(directory.idCalls).toContainEqual({ state: 'approved', limit: 25 });
      expect(lister.status).toBe(403);
      expect(lister.body).toMatchObject({ code: 'access.denied' });
      expect(lister.headers['cache-control']).toBe('no-store');
      expect(search.status).toBe(400);
      expect(search.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'search', code: 'tab' }] },
      });
      expect(JSON.stringify(logLines)).not.toMatch(/wombat/i);
    });

    it('takes the search from the body, reads candidates, and logs neither the term nor a name', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);

      const listed = await post(code, sessionHeaders(code, ROOT, 2), {
        tab: 'all',
        search: CANARY,
      });

      expect(listed.status).toBe(200);
      expect(list.queries[0]).toMatchObject({ tab: 'all', onlyIds: [sellerId(1)] });
      const logs = JSON.stringify(logLines);
      expect(logs).toContain('sellers.list');
      expect(logs).not.toContain(CANARY);
      expect(logs).not.toContain('Shop 1');
      // The correlation id of the request is on the line.
      expect(logLines.find((line) => line.msg === 'sellers.list-route')).toMatchObject({
        marketId: code,
        correlationId: expect.any(String) as unknown,
      });
    });

    it('refuses a visitor, a customer session and an admin whose role lacks the key; nothing is read', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);

      const visitor = await post(code, null);
      const customer = await post(code, sessionHeaders(code, CUSTOMER, 3, 'customer'));
      const support = await post(code, sessionHeaders(code, SUPPORT, 4));

      expect(visitor.status).toBe(401);
      expect(customer.status).toBe(401);
      expect(support.status).toBe(403);
      expect(support.body).toEqual({ statusCode: 403, code: 'access.denied' });
      expect(list.queries).toHaveLength(0);
      expect(access.calls).toHaveLength(0);
    });

    it('lets the Viewer default role list (the seed holds sellers.seller.view)', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);

      const listed = await post(code, sessionHeaders(code, VIEWER, 8));

      expect(listed.status).toBe(200);
      expect((listed.body as { items: unknown[] }).items).toHaveLength(1);
    });

    it('needs the CSRF token although it is a read', async () => {
      await boot();
      await seeded(code);

      const refused = await post(code, sessionHeaders(code, ROOT, 5), {}, { csrf: false });

      expect(refused.status).toBe(403);
      expect(list.queries).toHaveLength(0);
    });

    it('answers validation.failed with paths and codes only for a bad body', async () => {
      await boot();
      await seeded(code);

      const bad = await post(code, sessionHeaders(code, ROOT, 6), {
        tab: 'all',
        kind: 'onboarding',
        sellerId: CANARY,
      });

      expect(bad.status).toBe(400);
      expect(bad.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
      });
      expect(JSON.stringify(bad.body)).not.toContain(CANARY);
    });

    it('shows the status only with identity.seller-access.view: the list key alone gets hidden (AC 17)', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);

      const withKey = await post(code, sessionHeaders(code, VIEWER, 11));
      const withoutKey = await post(code, sessionHeaders(code, LISTER, 12));

      const statuses = (response: { body: unknown }) =>
        (response.body as { items: { status: unknown }[] }).items.map((item) => item.status);
      expect(withKey.status).toBe(200);
      expect(statuses(withKey)).toEqual(['awaiting-review']);
      expect(withoutKey.status).toBe(200);
      expect(statuses(withoutKey)).toEqual(['hidden']);
      // The hidden answer asks identity nothing.
      expect(access.calls).toHaveLength(1);
    });

    it('answers status null, not hidden, for a seller identity does not know', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);
      access.unknown = true;

      const listed = await post(code, sessionHeaders(code, ROOT, 13));

      expect(listed.status).toBe(200);
      expect((listed.body as { items: { status: unknown }[] }).items[0]!.status).toBeNull();
    });

    it('answers search.too-broad as 400 when the term names more than the cap, and reads no page', async () => {
      await boot();
      await seeded(code);
      list.overflow = true;

      const broad = await post(code, sessionHeaders(code, ROOT, 14), { tab: 'all', search: 'ab' });

      expect(broad.status).toBe(400);
      expect((broad.body as { code: string }).code).toBe('search.too-broad');
      expect(list.queries).toHaveLength(0);
      expect(access.calls).toHaveLength(0);
    });

    it('answers validation.failed for a bad cursor, a cursor of another tab and a limit out of range', async () => {
      await boot();
      await seeded(code);
      const foreign = `all.${sellerId(1)}`;

      const garbage = await post(code, sessionHeaders(code, ROOT, 15), { after: 'garbage' });
      const otherTab = await post(code, sessionHeaders(code, ROOT, 16), {
        tab: 'incomplete',
        after: foreign,
      });
      const zero = await post(code, sessionHeaders(code, ROOT, 17), { limit: 0 });
      const tooMany = await post(code, sessionHeaders(code, ROOT, 18), { limit: 51 });

      for (const [response, path] of [
        [garbage, 'after'],
        [otherTab, 'after'],
        [zero, 'limit'],
        [tooMany, 'limit'],
      ] as const) {
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path }] },
        });
      }
      expect(JSON.stringify(garbage.body)).not.toContain('garbage');
      expect(list.queries).toHaveLength(0);
    });

    it('takes limit 1 and limit 50 and asks the store for one row more (UX 8.2)', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1), row(2), row(3)]);

      const one = await post(code, sessionHeaders(code, ROOT, 19), { limit: 1 });
      const max = await post(code, sessionHeaders(code, ROOT, 20), { limit: 50 });

      expect(one.status).toBe(200);
      expect((one.body as { items: unknown[]; next: unknown }).items).toHaveLength(1);
      expect((one.body as { next: unknown }).next).toEqual(expect.any(String));
      expect(max.status).toBe(200);
      expect((max.body as { items: unknown[] }).items).toHaveLength(3);
      expect((max.body as { next: unknown }).next).toBeNull();
      expect(list.queries.map((q) => q.take)).toEqual([2, 51]);
    });

    it('serves the super list (list 15) and its file over POST, and refuses the others', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1), row(2)]);
      const route = (
        path: 'list' | 'export',
        headers: Record<string, string> | null,
        body: unknown,
        { csrf = true } = {},
      ) => {
        const call = http()
          .post(`/sellers/admin/sellers/${path}`)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
        if (headers === null) return call.send(body as object);
        return call
          .set('cookie', headers.cookie!)
          .set(csrf ? { 'x-csrf-token': headers['x-csrf-token']! } : {})
          .send(body as object);
      };

      const listed = await route('list', sessionHeaders(code, ROOT, 41), {
        view: 'awaiting-review',
        q: CANARY,
        pageSize: 10,
      });
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toMatchObject({
        tab: 'awaiting-review',
        total: 2,
        page: 1,
        pageSize: 10,
        paging: 'pages',
        hasNext: false,
        stateCounts: { approved: 2 },
        healthUnavailable: false,
      });
      const items = (listed.body as { items: { sellerId: string; actions: string[] }[] }).items;
      expect(items.map((item) => [item.sellerId, item.actions])).toEqual([
        [sellerId(1), ['open']],
        [sellerId(2), ['open']],
      ]);
      const checksOf = (body: unknown) =>
        (body as { items: { taxCheck: { problem: string } | null }[] }).items.map(
          (item) => item.taxCheck?.problem ?? null,
        );
      expect(checksOf(listed.body)).toEqual(['not-active', null]);
      const hidden = await route('list', sessionHeaders(code, LISTER, 42), {});
      expect(hidden.status).toBe(200);
      expect(hidden.body).toMatchObject({ stateCounts: null });
      // Who may not see tax details reads no check at all.
      expect(checksOf(hidden.body)).toEqual([null, null]);
      expect(
        (hidden.body as { items: { status: string; owner: unknown }[] }).items.map((item) => [
          item.status,
          item.owner,
        ]),
      ).toEqual([
        ['hidden', null],
        ['hidden', null],
      ]);
      expect(
        (await route('list', sessionHeaders(code, LISTER, 43), { view: 'approved' })).status,
      ).toBe(403);
      expect((await route('list', sessionHeaders(code, ROOT, 44), { sort: 'bogus' })).status).toBe(
        400,
      );
      expect((await route('list', sessionHeaders(code, SUPPORT, 45), {})).status).toBe(403);
      expect((await route('list', null, {})).status).toBe(401);
      expect(
        (await route('list', sessionHeaders(code, ROOT, 46), {}, { csrf: false })).status,
      ).toBe(403);

      const file = await route('export', sessionHeaders(code, ROOT, 47), {
        ids: `${sellerId(1)}`,
        columns: 'seller-id',
      });
      expect(file.status).toBe(200);
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.headers['content-disposition']).toMatch(
        /^attachment; filename="sellers-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      expect(file.text).toContain('Shop 1,shop-1,awaiting-review,');
      expect(file.text).not.toContain(OWNER.email);
      const missing = await route('export', sessionHeaders(code, ROOT, 48), {
        ids: '01990000-0000-7000-8000-0000000000ff',
      });
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({ code: 'file.not-found' });
      const many = Array.from({ length: 201 }, (_, i) => sellerId(100 + i)).join(',');
      const tooMany = await route('export', sessionHeaders(code, ROOT, 49), { ids: many });
      expect(tooMany.status).toBe(413);
      expect(tooMany.body).toMatchObject({ code: 'batch.too-large', details: { max: 200 } });
      const blank = await route('export', sessionHeaders(code, LISTER, 50), {});
      expect(blank.status).toBe(200);
      expect(blank.text).not.toContain(OWNER.email);
      expect((await route('export', sessionHeaders(code, SUPPORT, 51), {})).status).toBe(403);

      // Neither the search term nor a name or an address reaches a log line.
      expect(JSON.stringify(logLines)).not.toContain(CANARY);
      expect(JSON.stringify(logLines)).not.toMatch(/wombat/i);
    });

    it('is 503 sellers.unavailable, not an empty list, when identity cannot answer', async () => {
      await boot();
      await seeded(code);
      list.rows.set(code, [row(1)]);
      access.failing = true;

      const down = await post(code, sessionHeaders(code, ROOT, 7));

      expect(down.status).toBe(503);
      expect(down.body).toEqual({ statusCode: 503, code: 'sellers.unavailable' });
      expect(down.headers['cache-control']).toBe('no-store');
    });
  });
});
