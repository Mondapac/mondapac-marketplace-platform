import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CATEGORY_TAX_RULE_STORE } from '../src/modules/catalog/application/ports/category-tax-rule.store';
import { CATEGORY_TREE_READER } from '../src/modules/catalog/application/ports/category-tree.reader';
import {
  PRODUCT_TAX_CORRECTION_STORE,
  type ProductTaxCorrectionStore,
  type TaxCorrectionBatch,
  type TaxCorrectionItem,
} from '../src/modules/catalog/application/ports/product-tax-correction.store';
import { TAX_SECOND_ADMIN } from '../src/modules/catalog/application/ports/tax-second-admin';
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
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// An admin corrects the tax of sellers' products over HTTP (tax section PR 1.6): the real guards,
// controller, gates, use cases and two-step check, with the stores in memory. Proved here: the admin
// session, the CSRF token, the protected key, the code bound to the batch, the closed bodies and the
// statuses. The rules, the worker and the SQL are in test/db/catalog-product-tax-corrections.db-spec.ts.

const START = Temporal.Instant.from('2026-12-26T00:05:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const REASON = 'Checked with the guide.';
const BASE = '/catalog/admin/product-tax-corrections';
const KEY = 'catalog.tax-category.override';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CORRECTOR = id<'Account'>(0xa001);
const REVIEWER = id<'Account'>(0xa002);
const CORRECTOR_ROLE = id<'Role'>(0xc0f1);
const REVIEWER_ROLE = id<'Role'>(0xc0f2);
const PRODUCT = id<'Product'>(0xc001);
const CATEGORY = id<'Category'>(0xc101);

/** The Market's tax category codes: AU has two, ZZ three of its own. */
const PAIR = {
  AU: { fromTaxCode: 'gst_free', toTaxCode: 'taxable' },
  ZZ: { fromTaxCode: 'zz_zero', toTaxCode: 'zz_standard' },
} as const;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

/** Prepared and confirmed batches in memory, with one published product of a seller. */
class MemoryTaxCorrections {
  readonly batches: TaxCorrectionBatch[] = [];
  readonly lines: TaxCorrectionItem[] = [];
  constructor(private readonly taxCategoryCode: string) {}

  products: ProductTaxCorrectionStore['products'] = (_market, ids) =>
    Promise.resolve(
      ids
        .filter((productId) => productId === PRODUCT)
        .map((productId) => ({
          productId,
          scope: 'SELLER' as const,
          sellerId: id<'Seller'>(0xc301),
          pending: false,
          published: {
            revisionId: id<'ProductRevision'>(0xc201),
            taxCategoryCode: this.taxCategoryCode,
            categoryId: CATEGORY,
          },
        })),
    );
  add: ProductTaxCorrectionStore['add'] = (_market, batch, lines) => {
    this.batches.push({ ...batch, state: 'draft', version: 1 });
    this.lines.push(...lines.map((line) => ({ ...line, state: 'waiting' as const, skip: null })));
    return Promise.resolve();
  };
  find: ProductTaxCorrectionStore['find'] = (_market, batchId) =>
    Promise.resolve(this.batches.find((batch) => batch.id === batchId) ?? null);
  items: ProductTaxCorrectionStore['items'] = () => Promise.resolve(this.lines);
  confirm: ProductTaxCorrectionStore['confirm'] = (_market, batch) => {
    const at = this.batches.findIndex(
      (row) => row.id === batch.id && row.version === batch.version && row.state === 'draft',
    );
    if (at < 0) return Promise.resolve(false);
    this.batches[at] = { ...this.batches[at]!, state: 'queued', version: batch.version + 1 };
    return Promise.resolve(true);
  };
}

describe('product tax corrections over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let corrections: MemoryTaxCorrections;
  let sessions = 0;
  let secondAdmin: boolean;
  /** The session of the last `headersOf`. */
  let sessionId: Id<'Session'>;
  const http = () => request(app.getHttpServer());
  const marketOf = (code: string): MarketContext => testMarketContext(code, PLATFORM_TENANT_ID);

  async function boot(code: 'AU' | 'ZZ') {
    corrections = new MemoryTaxCorrections(PAIR[code].fromTaxCode);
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
          .overrideProvider(CATEGORY_TREE_READER)
          .useValue({
            nodes: () =>
              Promise.resolve([
                { id: CATEGORY, parentId: null, status: 'active', mergedIntoId: null },
              ]),
          })
          .overrideProvider(CATEGORY_TAX_RULE_STORE)
          .useValue(fixedTaxRules({ [CATEGORY]: PAIR[code].toTaxCode }))
          .overrideProvider(TAX_SECOND_ADMIN)
          .useValue({ rule: () => Promise.resolve({ required: secondAdmin }) })
          .overrideProvider(PRODUCT_TAX_CORRECTION_STORE)
          .useValue(corrections),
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
      fakes.factors.set(account, {
        id: id<'SecondFactor'>(0xf300 + n),
        marketId,
        accountId: account,
        state: 'active',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: START,
        lockedAt: null,
        createdAt: START,
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
        version: 1,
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
    admin(1, CORRECTOR, CORRECTOR_ROLE, [KEY]);
    admin(2, REVIEWER, REVIEWER_ROLE, ['catalog.product.approve']);
  }

  function headersOf(code: string, account: Id<'Account'> | null, withCsrf = true) {
    const base = { 'x-market-id': code, ...panelHeaders(code, 'admin') };
    if (account === null) return base;
    const issued = tokens.issue();
    sessionId = id<'Session'>(0xf100 + (sessions += 1));
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: sessionId,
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
    secondAdmin = false;
    clock = new FixedClock(START);
  });
  afterEach(async () => {
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const body = { productIds: [PRODUCT], target: 'category', reason: REASON };

    it('prepares, asks for the code of this batch, confirms and answers how far it is', async () => {
      await boot(code);
      const headers = headersOf(code, CORRECTOR);
      const options = await http().get(`${BASE}/options`).set(headers);
      expect(options.status).toBe(200);
      const { taxCategories } = options.body as { taxCategories: { code: string }[] };
      expect(taxCategories.map((category) => category.code)).toEqual(
        expect.arrayContaining(Object.values(PAIR[code])),
      );
      const prepared = await http().post(BASE).set(headers).send(body);
      expect(prepared.status).toBe(200);
      expect(prepared.body).toEqual({
        draft: {
          id: corrections.batches[0]!.id,
          subject: `${corrections.batches[0]!.id}:1:${corrections.batches[0]!.digest}`,
          expiresAt: '2026-12-26T00:35:00Z',
        },
        products: 1,
        groups: [{ ...PAIR[code], products: 1 }],
        skipped: [],
        sellers: 1,
        differ: 0,
        pending: 0,
      });
      const { id: batchId, subject } = (prepared.body as { draft: { id: string; subject: string } })
        .draft;
      const confirm = () => http().post(`${BASE}/${batchId}/confirm`).set(headers).send({});
      const proof = (given: string) => {
        const key = `${code}|${sessionId}|${KEY}`;
        fakes.stepUpProofs.set(key, clock.now());
        fakes.stepUpSubjects.set(key, given);
      };

      const without = await confirm();
      expect(without.status).toBe(403);
      expect(without.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: KEY },
      });
      proof(`${batchId}:2:${corrections.batches[0]!.digest}`);
      expect((await confirm()).status).toBe(403);
      expect((await http().get(`${BASE}/${batchId}`).set(headers)).status).toBe(404);

      proof(subject);
      const confirmed = await confirm();
      expect(confirmed.status).toBe(200);
      const counts = { waiting: 1, corrected: 0, failed: 0, skipped: [] };
      const queued = { id: batchId, state: 'queued', ...counts };
      expect(confirmed.body).toEqual(queued);
      proof(subject);
      expect((await confirm()).status).toBe(404);
      const read = await http().get(`${BASE}/${batchId}`).set(headers);
      expect(read.status).toBe(200);
      expect(read.body).toEqual(queued);
      expect(read.headers['cache-control']).toBe('no-store');
    });

    it('answers 401, 403, 400, 404 and 413, and stores nothing', async () => {
      await boot(code);
      const headers = headersOf(code, CORRECTOR);
      const send = (as: Record<string, string>, sent: object) =>
        http().post(BASE).set(as).send(sent);

      expect((await send(headersOf(code, null), body)).status).toBe(401);
      expect((await send(headersOf(code, REVIEWER), body)).status).toBe(403);
      expect((await send(headersOf(code, CORRECTOR, false), body)).status).toBe(403);
      const read = await http().get(`${BASE}/options`).set(headersOf(code, REVIEWER));
      expect(read.status).toBe(403);
      for (const wrong of [
        { ...body, all: true },
        { ...body, taxCategoryCode: PAIR[code].toTaxCode },
        { ...body, target: 'tax-category' },
        { ...body, target: 'tax-category', taxCategoryCode: 'nothing' },
        { ...body, target: 'toString' },
        { ...body, productIds: [] },
        { ...body, productIds: [PRODUCT, PRODUCT] },
        { ...body, reason: 'no' },
      ]) {
        const refused = await send(headers, wrong);
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({ code: 'validation.failed' });
      }
      const missing = await send(headers, { ...body, productIds: [PRODUCT, CATEGORY] });
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({ code: 'product.not-found' });
      const productIds = Array.from({ length: 201 }, (_, n) => id<'Product'>(0xd000 + n));
      const large = await send(headers, { ...body, productIds });
      expect(large.status).toBe(413);
      expect(large.body).toMatchObject({ code: 'batch.too-large', details: { max: 200 } });
      // Nothing is left to correct: an answer, and no batch.
      const same = { ...body, target: 'tax-category', taxCategoryCode: PAIR[code].fromTaxCode };
      expect((await send(headers, same)).body).toMatchObject({
        draft: null,
        products: 0,
        skipped: [{ code: 'tax.unchanged', products: 1 }],
      });
      secondAdmin = true;
      const blocked = await send(headers, body);
      expect(blocked.status).toBe(409);
      expect(blocked.body).toMatchObject({ code: 'tax.second-admin-no-step' });
      expect(corrections.batches).toEqual([]);
    });
  });

  it('documents the four routes and their statuses in OpenAPI', async () => {
    await boot('AU');
    const { paths } = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    const statuses = (path: string, method: string) =>
      Object.keys(paths[`${BASE}${path}`]?.[method]?.responses ?? {});
    expect(statuses('', 'post')).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404', '409', '413', '415', '503']),
    );
    expect(statuses('/{correctionId}/confirm', 'post')).toEqual(
      expect.arrayContaining(['200', '401', '403', '404', '409', '415', '503']),
    );
    expect(statuses('/options', 'get')).toEqual(
      expect.arrayContaining(['200', '401', '403', '503']),
    );
    expect(statuses('/{correctionId}', 'get')).toEqual(
      expect.arrayContaining(['200', '401', '403', '404', '503']),
    );
  });
});
