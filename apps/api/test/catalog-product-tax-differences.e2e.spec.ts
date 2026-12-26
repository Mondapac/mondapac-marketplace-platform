import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ADMIN_PRODUCTS_READER } from '../src/modules/catalog/application/ports/admin-products.reader';
import { CATEGORY_TAX_RULE_STORE } from '../src/modules/catalog/application/ports/category-tax-rule.store';
import { CATEGORY_TREE_READER } from '../src/modules/catalog/application/ports/category-tree.reader';
import { PRODUCT_TAX_ACCEPTANCE_STORE } from '../src/modules/catalog/application/ports/product-tax-acceptance.store';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fixedTaxRules } from './support/category-tax';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { MemoryTaxAcceptances } from './support/product-tax-acceptances';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The products whose tax differs from their category over HTTP (tax section PR 1.5): the real
// guards, controller, gates and use cases, with the stores in memory. Proved here: the admin
// session, the CSRF token, the two keys, the closed bodies and the statuses. The rules are in
// product-tax-differences.use-cases.spec.ts, the SQL in test/db/catalog-admin-products.db-spec.ts.

const START = Temporal.Instant.from('2026-12-26T00:05:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const REASON = 'Checked with the guide.';
const BASE = '/catalog/admin/product-tax-differences';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const APPROVER = id<'Account'>(0xa001);
const VIEWER = id<'Account'>(0xa002);
const APPROVER_ROLE = id<'Role'>(0xc0f1);
const VIEWER_ROLE = id<'Role'>(0xc0f2);
const PRODUCT = id<'Product'>(0xc001);
const CATEGORY = id<'Category'>(0xc101);

/** The Market's tax category codes: AU has two, ZZ three of its own. */
const PAIR = {
  AU: { taxCategoryCode: 'gst_free', categoryTaxCode: 'taxable' },
  ZZ: { taxCategoryCode: 'zz_zero', categoryTaxCode: 'zz_standard' },
} as const;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('product tax differences over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let acceptances: MemoryTaxAcceptances;
  let sessions = 0;
  const http = () => request(app.getHttpServer());
  const marketOf = (code: string): MarketContext => testMarketContext(code, PLATFORM_TENANT_ID);

  async function boot(code: 'AU' | 'ZZ') {
    acceptances = new MemoryTaxAcceptances([
      {
        productId: PRODUCT,
        published: {
          revisionId: id<'ProductRevision'>(0xc201),
          taxCategoryCode: PAIR[code].taxCategoryCode,
          categoryId: CATEGORY,
        },
        accepted: null,
      },
    ]);
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info', API_DOCS_ENABLED: 'true' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(ADMIN_PRODUCTS_READER)
          .useValue({ counts: () => Promise.resolve([9]) })
          .overrideProvider(CATEGORY_TREE_READER)
          .useValue({
            nodes: () =>
              Promise.resolve([
                { id: CATEGORY, parentId: null, status: 'active', mergedIntoId: null },
              ]),
          })
          .overrideProvider(CATEGORY_TAX_RULE_STORE)
          .useValue(fixedTaxRules({ [CATEGORY]: PAIR[code].categoryTaxCode }))
          .overrideProvider(PRODUCT_TAX_ACCEPTANCE_STORE)
          .useValue(acceptances),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'tax-0001'), {});
    const marketId = code as AccountState['marketId'];
    const admin = (n: number, account: Id<'Account'>, role: Id<'Role'>, keys: string[]) => {
      fakes.seedRole({
        id: role,
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: `Role ${n}`,
        permissionKeys: keys,
        version: 1,
        createdAt: START,
      });
      fakes.seedAccount({
        id: account,
        marketId,
        population: 'admin',
        email: { typed: `a${n}@example.com`, normalized: `a${n}@example.com` },
        displayName: `Admin ${n}`,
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
        accountId: account,
        roleId: role,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    admin(1, APPROVER, APPROVER_ROLE, ['catalog.product.approve']);
    admin(2, VIEWER, VIEWER_ROLE, ['catalog.product.view']);
  }

  function headersOf(code: string, account: Id<'Account'> | null, withCsrf = true) {
    const base = { 'x-market-id': code, ...panelHeaders(code, 'admin') };
    if (account === null) return base;
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf100 + (sessions += 1)),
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
      ...base,
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      ...(withCsrf ? { 'x-csrf-token': csrfTokenFor(issued.token) } : {}),
    };
  }

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
  });
  afterEach(async () => {
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (market) => {
    const code = market;
    const body = {
      differences: [{ ...PAIR[code], productIds: [PRODUCT] }],
      reason: REASON,
    };

    it('accepts, takes back and counts', async () => {
      await boot(code);
      const approver = headersOf(code, APPROVER);
      const done = { counts: { done: 1, skipped: 0 } };
      const accepted = await http().post(`${BASE}/accept`).set(approver).send(body);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toEqual({
        ...done,
        results: [{ productId: PRODUCT, outcome: 'done' }],
      });
      expect(acceptances.stored).toHaveLength(1);
      const again = await http().post(`${BASE}/accept`).set(approver).send(body);
      expect(again.body).toEqual({
        counts: { done: 0, skipped: 1 },
        results: [{ productId: PRODUCT, outcome: 'skipped', reason: 'tax.already-accepted' }],
      });
      const reopened = await http()
        .post(`${BASE}/reopen`)
        .set(approver)
        .send({ productIds: [PRODUCT] });
      expect(reopened.status).toBe(200);
      expect(reopened.body).toMatchObject(done);

      const counted = await http().get(`${BASE}/readiness`).set(headersOf(code, VIEWER));
      expect(counted.status).toBe(200);
      expect(counted.body).toEqual({ productsToCheck: 9 });
      expect(counted.headers['cache-control']).toBe('no-store');
    });

    it('answers 401, 403, 400, 404 and 413, and stores nothing', async () => {
      await boot(code);
      const viewer = headersOf(code, VIEWER);
      const approver = headersOf(code, APPROVER);
      const accept = (headers: Record<string, string>, sent: object) =>
        http().post(`${BASE}/accept`).set(headers).send(sent);

      expect((await accept(headersOf(code, null), body)).status).toBe(401);
      expect((await accept(viewer, body)).status).toBe(403);
      expect((await accept(headersOf(code, APPROVER, false), body)).status).toBe(403);
      expect((await http().get(`${BASE}/readiness`).set(approver)).status).toBe(403);
      const closed = await accept(approver, { ...body, all: true });
      expect(closed.status).toBe(400);
      expect(closed.body).toMatchObject({ code: 'validation.failed' });
      const unknown = { ...PAIR[code], productIds: [id<'Product'>(0xc999)] };
      const missing = await accept(approver, { ...body, differences: [unknown] });
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({ code: 'product.not-found' });
      const productIds = Array.from({ length: 201 }, (_, n) => id<'Product'>(0xd000 + n));
      const large = await http().post(`${BASE}/reopen`).set(approver).send({ productIds });
      expect(large.status).toBe(413);
      expect(large.body).toMatchObject({ code: 'batch.too-large', details: { max: 200 } });
      expect(acceptances.stored).toEqual([]);
    });
  });

  it('documents the three routes and their statuses in OpenAPI', async () => {
    await boot('AU');
    const { paths } = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    const statuses = (path: string, method: string) =>
      Object.keys(paths[`${BASE}/${path}`]?.[method]?.responses ?? {});
    expect(statuses('readiness', 'get')).toEqual(
      expect.arrayContaining(['200', '401', '403', '503']),
    );
    for (const path of ['accept', 'reopen']) {
      expect(statuses(path, 'post')).toEqual(
        expect.arrayContaining(['200', '400', '401', '403', '404', '409', '413', '415', '503']),
      );
    }
  });
});
