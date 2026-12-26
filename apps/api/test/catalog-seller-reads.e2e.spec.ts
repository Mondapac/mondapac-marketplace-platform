import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import ExcelJS from 'exceljs';
import request from 'supertest';
import {
  ALLOWED_PRODUCT_TYPES_READER,
  type AllowedProductTypes,
} from '../src/modules/catalog/application/ports/allowed-product-types.reader';
import { OFFER_REPOSITORY } from '../src/modules/catalog/application/ports/offer.repository';
import {
  OWN_CATALOG_READER,
  type OwnProductRow,
} from '../src/modules/catalog/application/ports/own-catalog.reader';
import { PRODUCT_REVISION_REPOSITORY } from '../src/modules/catalog/application/ports/product-revision.repository';
import { WORKING_COPY_REPOSITORY } from '../src/modules/catalog/application/ports/working-copy.repository';
import { Offer } from '../src/modules/catalog/domain/offer';
import { ATTRIBUTE_VALUE_SUGGESTION_STORE } from '../src/modules/catalog/application/ports/attribute-value-suggestion.store';
import { PRODUCT_REPOSITORY } from '../src/modules/catalog/application/ports/product.repository';
import { PRODUCT_REVISION_HISTORY_READER } from '../src/modules/catalog/application/ports/product-revision-history.reader';
import { Product, type ProductState } from '../src/modules/catalog/domain/product';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { OFFER_PENDING_CHANGE_REPOSITORY } from '../src/modules/catalog/application/ports/offer-pending-change.repository';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { InMemoryOfferPendingChanges } from './support/catalog-offer-edit-review-fakes';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller read routes over HTTP (catalog design 8.2, 9.2a): the real guards,
// controller, gate and the real `own-offer.create-on-platform-product` use case, with identity's
// ports and catalog's stores as in-memory fakes. Proved here: the seller session, the CSRF token,
// the key, the closed body, the status of each refusal, the throttle headers and the log line.

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const PRODUCT = id<'Product'>(0xc001);
const VARIANT = id<'Variant'>(0xc101);

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Collects a binary answer for supertest. */
function binary(
  res: request.Response,
  callback: (error: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

async function firstSheet(bytes: Buffer): Promise<ExcelJS.Worksheet> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as never);
  return workbook.worksheets[0]!;
}

function cellsOf(sheet: ExcelJS.Worksheet, row: number): string[] {
  const values: string[] = [];
  sheet.getRow(row).eachCell({ includeEmpty: true }, (cell) => values.push(cell.text));
  return values;
}

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('seller read routes over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let product: Product | null;
  let changeRequest: unknown;
  let offer: Offer | null;
  let listed: { products: Product[]; offers: Offer[] };
  let pageCalls: unknown[];
  let listCalls: { sellerId: unknown; filter: unknown; order: unknown; page: unknown }[];
  let countCalls: { sellerId: unknown; filters: unknown }[];
  let pageRows: OwnProductRow[];
  let idCalls: { sellerId: unknown; filter: unknown; order: unknown; limit: unknown }[];
  let rowCalls: { sellerId: unknown; ids: unknown }[];
  let viewTotals: Record<string, number>;
  let allowed: AllowedProductTypes | null;
  let allowedAsked: unknown[];
  const pageIds = () => pageRows.map((row) => row.productId);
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
          .overrideProvider(PRODUCT_REPOSITORY)
          .useValue({ findById: () => Promise.resolve(product) })
          .overrideProvider(ATTRIBUTE_VALUE_SUGGESTION_STORE)
          .useValue({ listOfProduct: () => Promise.resolve([]) })
          .overrideProvider(WORKING_COPY_REPOSITORY)
          .useValue({ find: () => Promise.resolve(null) })
          .overrideProvider(PRODUCT_REVISION_REPOSITORY)
          .useValue({
            find: () => Promise.resolve(null),
            latestChangeRequest: () => Promise.resolve(changeRequest),
          })
          // The product's revision history (revision history phase 4): one revision a member of
          // the shop sent and an admin sent back.
          .overrideProvider(PRODUCT_REVISION_HISTORY_READER)
          .useValue({
            // Three revisions, newest first, paged by `below` and `limit` as the database does.
            page: (_market: unknown, _product: unknown, below: number | null, limit: number) =>
              Promise.resolve({
                total: 3,
                records: [
                  ...[3, 2].map((no) => ({
                    revisionId: id<'ProductRevision'>(0xd000 + no),
                    revisionNo: no,
                    kind: 'submission' as const,
                    authorKind: 'admin' as const,
                    authorAccountId: id<'Account'>(0xa0a0),
                    actingAdminAccountId: null,
                    submittedAt: START.add({ hours: 1 + no }),
                    sensitiveReasons: [],
                    decision: null,
                  })),
                  {
                    revisionId: id<'ProductRevision'>(0xd001),
                    revisionNo: 1,
                    kind: 'submission',
                    authorKind: 'seller',
                    authorAccountId: OWNER,
                    actingAdminAccountId: null,
                    submittedAt: START,
                    sensitiveReasons: ['name'],
                    decision: {
                      outcome: 'changes-requested',
                      publishKind: null,
                      supersededCause: null,
                      reasonCode: 'photos',
                      decidedByKind: 'admin',
                      decidedByAccountId: id<'Account'>(0xa0a0),
                      decidedAt: START.add({ hours: 1 }),
                    },
                  },
                ]
                  .filter((row) => below === null || row.revisionNo < below)
                  .slice(0, limit),
              }),
          })
          .overrideProvider(OFFER_REPOSITORY)
          .useValue({ findById: () => Promise.resolve(offer) })
          // The own-Offer read carries the latest held change (slice 2c); no database here.
          .overrideProvider(OFFER_PENDING_CHANGE_REPOSITORY)
          .useValue(new InMemoryOfferPendingChanges())
          .overrideProvider(ALLOWED_PRODUCT_TYPES_READER)
          .useValue({
            allowedFor: (_context: unknown, sellerId: unknown) => {
              allowedAsked.push(sellerId);
              return Promise.resolve(allowed);
            },
          })
          .overrideProvider(OWN_CATALOG_READER)
          .useValue({
            listProducts: (_m: unknown, _s: unknown, page: unknown) => {
              pageCalls.push(page);
              return Promise.resolve(listed.products);
            },
            countProductViews: (_m: unknown, sellerId: unknown, filters: unknown) => {
              countCalls.push({ sellerId, filters });
              return Promise.resolve({ byStatus: viewTotals, inReview: 1 });
            },
            listProductIds: (
              _m: unknown,
              sellerId: unknown,
              filter: unknown,
              order: unknown,
              limit: unknown,
            ) => {
              idCalls.push({ sellerId, filter, order, limit });
              const total = Object.values(viewTotals).reduce((sum, n) => sum + n, 0);
              // The snapshot is capped at the limit the use case asks for.
              const ids =
                total > 1000 ? Array.from({ length: Number(limit) }, () => PRODUCT) : pageIds();
              return Promise.resolve({ kind: 'ids', ids });
            },
            listProductRowsByIds: (_m: unknown, sellerId: unknown, ids: unknown) => {
              rowCalls.push({ sellerId, ids });
              return Promise.resolve(pageRows);
            },
            listProductPage: (
              _m: unknown,
              sellerId: unknown,
              filter: unknown,
              order: unknown,
              page: unknown,
            ) => {
              listCalls.push({ sellerId, filter, order, page });
              return Promise.resolve({ kind: 'rows', rows: pageRows });
            },
            listOffers: (_m: unknown, _s: unknown, page: unknown) => {
              pageCalls.push(page);
              return Promise.resolve(listed.offers);
            },
            findWorkingCopies: () => Promise.resolve([]),
            productLabels: () => Promise.resolve([]),
            sellUnitsOf: () =>
              Promise.resolve([{ variantId: VARIANT, variantSku: 'SKU-1-A', selling: false }]),
            offerStatusCounts: () =>
              Promise.resolve({ draft: 0, pendingFirstPublish: 0, changesNeeded: 0, published: 0 }),
            pendingQueueSellerIds: () => Promise.resolve([]),
            pendingReviewCount: () => Promise.resolve(0),
            productForm: () => Promise.resolve({ fields: [], categories: [] }),
            productCategories: () =>
              Promise.resolve([{ categoryId: 'c1', parentId: null, names: { en: 'Pantry' } }]),
          }),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const state = (code: string): ProductState => ({
    id: PRODUCT,
    marketId: code as AccountState['marketId'],
    scope: 'SELLER',
    ownerSellerId: SELLER,
    createdBySellerId: SELLER,
    typeCode: 'simple',
    variantModel: 'single',
    familyCode: 'default',
    productCode: 'P00000001',
    status: 'draft',
    discardedAt: null,
    withdrawnAt: null,
    retiredAt: null,
    pausedAt: null,
    pausedByAccountId: null,
    ownBrand: false,
    lastChangedAt: START,
    version: 3,
    createdAt: START,
    publishedRevisionId: null,
    pendingRevisionId: null,
    pendingSubmittedAt: null,
    variants: [],
  });

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'offer-0001'), {});
    const marketId = code as AccountState['marketId'];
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
    fakes.seedAccount({
      id: OWNER,
      marketId,
      population: 'seller',
      email: { typed: 'Owner@Example.com', normalized: 'owner@example.com' },
      displayName: 'Owner',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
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
    product = Product.restore(state(code));
  }

  function sessionOf(code: string) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf101),
        marketId: code as AccountState['marketId'],
        accountId: OWNER,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-seller-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const get = (code: string, path: string, extra: Record<string, string>) =>
    http()
      .get(path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...extra });

  const offerOf = (code: string, sellerId = SELLER): Offer => {
    const created = Offer.create({
      id: id<'Offer'>(0xa501),
      marketId: code as AccountState['marketId'],
      sellerId,
      productId: PRODUCT,
      sellerSku: 'SKU-1',
      conditionCode: 'new',
      description: { en: 'mine' },
      now: START,
    });
    if (!created.ok) throw new Error(created.error.code);
    return created.value;
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    product = null;
    changeRequest = null;
    offer = null;
    listed = { products: [], offers: [] };
    pageCalls = [];
    listCalls = [];
    countCalls = [];
    pageRows = [];
    idCalls = [];
    rowCalls = [];
    viewTotals = { draft: 3, published: 1, matched: 1, retired: 1 };
    allowed = 'all';
    allowedAsked = [];
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the read routes and the export in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    for (const [path, statuses] of [
      ['/catalog/seller/products', ['200', '400', '403', '503']],
      ['/catalog/seller/products/export', ['200', '400', '401', '403', '404', '413', '503']],
      ['/catalog/seller/products/{productId}', ['200', '403', '404', '503']],
      [
        '/catalog/seller/products/{productId}/revision-history',
        ['200', '400', '403', '404', '503'],
      ],
      ['/catalog/seller/offers', ['200', '400', '403', '503']],
      ['/catalog/seller/offers/{offerId}', ['200', '403', '404', '503']],
    ] as const) {
      for (const status of statuses) {
        expect(document.paths[path]?.get?.responses).toHaveProperty(status);
      }
    }
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('lists the seller’s products with no-store and passes a parsed page to the store', async () => {
      await boot();
      await seeded(code);
      listed = { products: [product!], offers: [] };

      const answer = await get(
        code,
        `/catalog/seller/products?limit=5&afterId=${id<'Product'>(0xc999)}`,
        sessionOf(code),
      );

      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toMatchObject({
        items: [{ productId: PRODUCT, status: 'draft', draftName: null }],
        nextAfterId: null,
      });
      expect(pageCalls).toEqual([{ afterId: id<'Product'>(0xc999), limit: 6 }]);
      expect(
        logLines.find((l) => l.msg === 'catalog.own-products-list' && l.outcome),
      ).toMatchObject({ outcome: 'ok', marketId: code });
    });

    it('refuses a bad limit, a bad afterId and an unknown query key without touching the store', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      for (const [query, path] of [
        ['limit=0', 'limit'],
        ['limit=abc', 'limit'],
        ['limit=51', 'limit'],
        ['afterId=nope', 'afterId'],
        ['sellerId=x', 'sellerId'],
      ] as const) {
        const answer = await get(code, `/catalog/seller/products?${query}`, session);
        expect(answer.status).toBe(400);
        expect(answer.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path }] },
        });
      }
      expect(pageCalls).toHaveLength(0);
    });

    it('lists in list mode with views, counts and a parsed query, scoped to the calling seller', async () => {
      await boot();
      await seeded(code);

      const answer = await get(
        code,
        '/catalog/seller/products?view=live&q=dates&paused=false&sort=name&page=2&pageSize=50&typeCode=simple',
        sessionOf(code),
      );

      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toEqual({
        items: [],
        total: 2,
        page: 2,
        pageSize: 50,
        counts: { all: 6, drafts: 3, live: 2, inactive: 1, inReview: 1 },
      });
      expect(countCalls).toHaveLength(1);
      expect(countCalls[0]!.sellerId).toBe(SELLER);
      expect(pageCalls).toHaveLength(0);
      expect(
        logLines.find((l) => l.msg === 'catalog.own-products-list' && l.outcome),
      ).toMatchObject({ outcome: 'ok', marketId: code });
    });

    it('reads the list from the first page when only page is given, and reads past the end as empty', async () => {
      await boot();
      await seeded(code);

      const first = await get(code, '/catalog/seller/products?page=1', sessionOf(code));
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ page: 1, pageSize: 25, total: 6 });
      expect(listCalls[0]).toMatchObject({
        sellerId: SELLER,
        order: { sort: 'updated', direction: 'desc' },
        page: { offset: 0, limit: 25 },
        filter: { inReview: false, paused: null, text: null },
      });
      const past = await get(code, '/catalog/seller/products?page=3', sessionOf(code));
      expect(past.status).toBe(200);
      expect(listCalls).toHaveLength(1);
    });

    it('refuses a bad list query with validation.failed and without touching the store', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      for (const [query, path] of [
        ['view=active', 'view'],
        ['page=0', 'page'],
        ['page=abc', 'page'],
        ['page=20001&pageSize=50', 'page'],
        ['page=1&pageSize=30', 'pageSize'],
        ['page=1&paused=yes', 'paused'],
        ['page=1&status=withdrawn', 'status'],
        ['page=1&sort=price', 'sort'],
        ['page=1&categoryId=nope', 'categoryId'],
        ['page=1&q=' + 'x'.repeat(101), 'q'],
        ['page=1&q=a%00b', 'q'],
        ['page=1&limit=5', 'limit'],
        ['page=1&afterId=' + id<'Product'>(0xc999), 'afterId'],
        ['page=1&sellerId=x', 'sellerId'],
      ] as const) {
        const answer = await get(code, `/catalog/seller/products?${query}`, session);
        expect(answer.status).toBe(400);
        expect(answer.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path }] },
        });
      }
      expect(countCalls).toHaveLength(0);
      expect(listCalls).toHaveLength(0);
      expect(idCalls).toHaveLength(0);
      expect(rowCalls).toHaveLength(0);
    });

    const exportRow = (overrides: Partial<OwnProductRow> = {}): OwnProductRow => ({
      productId: PRODUCT,
      productCode: `${code}-000184`,
      typeCode: 'simple',
      status: 'published',
      name: 'Lamb cutlets 500 g',
      draftName: null,
      primaryImageId: null,
      categoryId: null,
      categoryName: 'Meat',
      offerCount: 6,
      pausedAt: null,
      hasPublishedRevision: true,
      hasPendingRevision: false,
      pendingSubmittedAt: null,
      lastChangedAt: START,
      createdAt: START,
      ...overrides,
    });

    it('streams the CSV of the filter as a no-store attachment, scoped to the calling seller', async () => {
      await boot();
      await seeded(code);
      pageRows = [exportRow(), exportRow({ name: '=1+1', pausedAt: START })];

      const answer = await get(
        code,
        '/catalog/seller/products/export?view=live&q=lamb&paused=false&sort=name&direction=desc&columns=offers,code',
        sessionOf(code),
      ).buffer(true);

      expect(answer.status).toBe(200);
      expect(answer.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(answer.headers['content-disposition']).toBe(
        'attachment; filename="products-2026-10-09.csv"',
      );
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
      expect(answer.text).toBe(
        '\uFEFFProduct,Status,Category,Offers,Product code\r\n' +
          `Lamb cutlets 500 g,Live,Meat,6,${code}-000184\r\n` +
          `'=1+1,Live (paused),Meat,6,${code}-000184\r\n`,
      );
      expect(countCalls).toHaveLength(0);
      expect(idCalls[0]).toMatchObject({
        sellerId: SELLER,
        order: { sort: 'name', direction: 'desc' },
        limit: 10_001,
        filter: { statuses: ['published', 'matched'], paused: false, text: 'lamb' },
      });
      expect(rowCalls[0]).toMatchObject({ sellerId: SELLER, ids: [PRODUCT, PRODUCT] });
      expect(
        logLines.find((l) => l.msg === 'catalog.own-products-export' && l.outcome),
      ).toMatchObject({ outcome: 'ok', marketId: code });
    });

    it('streams an XLSX with the same header and every cell as a string', async () => {
      await boot();
      await seeded(code);
      pageRows = [exportRow({ name: '=SUM(A1)' })];

      const answer = await get(
        code,
        '/catalog/seller/products/export?format=xlsx&columns=offers,type,created',
        sessionOf(code),
      )
        .buffer(true)
        .parse(binary);

      expect(answer.status).toBe(200);
      expect(answer.headers['content-type']).toBe(XLSX_TYPE);
      expect(answer.headers['content-disposition']).toBe(
        'attachment; filename="products-2026-10-09.xlsx"',
      );
      expect(answer.headers['cache-control']).toBe('no-store');
      const bytes = answer.body as Buffer;
      expect(bytes.subarray(0, 4).toString('hex')).toBe('504b0304');
      const sheet = await firstSheet(bytes);
      expect(sheet.name).toBe('Products');
      expect(sheet.rowCount).toBe(2);
      expect(cellsOf(sheet, 1)).toEqual([
        'Product',
        'Status',
        'Category',
        'Offers',
        'Product type',
        'Created',
      ]);
      expect(cellsOf(sheet, 2)).toEqual([
        '=SUM(A1)',
        'Live',
        'Meat',
        '6',
        'simple',
        '2026-10-09T10:00:00Z',
      ]);
    });

    it('exports the selected rows and answers product.not-found when one is not the seller’s', async () => {
      await boot();
      await seeded(code);
      pageRows = [exportRow()];

      const mine = await get(
        code,
        `/catalog/seller/products/export?productIds=${PRODUCT}`,
        sessionOf(code),
      ).buffer(true);
      expect(mine.status).toBe(200);
      expect(idCalls[0]).toMatchObject({ filter: { productIds: [PRODUCT] } });

      // The store keeps only the seller's products: a stranger's id lowers the count.
      const other = id<'Product'>(0xc777);
      const refused = await get(
        code,
        `/catalog/seller/products/export?productIds=${PRODUCT},${other}`,
        sessionOf(code),
      );
      expect(refused.status).toBe(404);
      expect(refused.headers['cache-control']).toBe('no-store');
      expect(refused.body).toEqual({ statusCode: 404, code: 'product.not-found' });
      expect(idCalls).toHaveLength(2);
      expect(rowCalls).toHaveLength(1);
    });

    it('refuses a request over the row cap or the id cap with 413 and writes nothing', async () => {
      await boot();
      await seeded(code);
      viewTotals = { published: 10_001 };

      const rows = await get(code, '/catalog/seller/products/export', sessionOf(code));
      expect(rows.status).toBe(413);
      expect(rows.body).toEqual({
        statusCode: 413,
        code: 'batch.too-large',
        details: { max: 10_000, total: 10_001 },
      });
      const idList = Array.from({ length: 101 }, (_, n) => id<'Product'>(0xd000 + n)).join(',');
      const idsOver = await get(
        code,
        `/catalog/seller/products/export?productIds=${idList}`,
        sessionOf(code),
      );
      expect(idsOver.status).toBe(413);
      expect(idsOver.body).toMatchObject({ code: 'batch.too-large', details: { max: 100 } });
      expect(listCalls).toHaveLength(0);
      // Only the oversized row request reads ids (it is refused before any row is read); the id
      // cap is refused before any read.
      expect(idCalls).toHaveLength(1);
      expect(rowCalls).toHaveLength(0);
    });

    it('refuses a bad export query with validation.failed and without touching the store', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      for (const [query, path] of [
        ['format=pdf', 'format'],
        ['columns=product,price', 'columns'],
        ['view=active', 'view'],
        ['paused=yes', 'paused'],
        ['sort=price', 'sort'],
        ['page=1', 'page'],
        ['pageSize=25', 'pageSize'],
        ['limit=5', 'limit'],
        ['afterId=' + id<'Product'>(0xc999), 'afterId'],
        ['sellerId=' + SELLER, 'sellerId'],
        ['scope=PLATFORM', 'scope'],
        ['ids=' + PRODUCT, 'ids'],
        ['productIds=nope', 'productIds'],
        [`productIds=${PRODUCT},${PRODUCT}`, 'productIds'],
      ] as const) {
        const answer = await get(code, `/catalog/seller/products/export?${query}`, session);
        expect(answer.status).toBe(400);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path }] },
        });
      }
      expect(countCalls).toHaveLength(0);
      expect(listCalls).toHaveLength(0);
      expect(idCalls).toHaveLength(0);
      expect(rowCalls).toHaveLength(0);
    });

    it('needs a seller session for the export', async () => {
      await boot();
      await seeded(code);

      const anonymous = await get(code, '/catalog/seller/products/export', {});
      expect(anonymous.status).toBe(401);
      expect(countCalls).toHaveLength(0);
    });

    it('serves the product form options from the Market configuration, before any product id', async () => {
      await boot();
      await seeded(code);

      const answer = await get(code, '/catalog/seller/products/options', sessionOf(code));

      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      const body = answer.body as {
        productTypes: string[];
        conditions: string[];
        locales: { default: string; supported: string[] };
        taxCategories: { code: string; labelKey: string }[];
        categories: {
          categoryId: string;
          parentId: string | null;
          names: Record<string, string>;
        }[];
        sellerCanCreateProduct: boolean;
        productStatuses: string[];
        offerStatuses: string[];
      };
      expect(body.productTypes.length).toBeGreaterThan(0);
      expect(body.conditions.length).toBeGreaterThan(0);
      expect(body.locales.supported).toContain(body.locales.default);
      expect(body.taxCategories.length).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('taxCategoryCodes');
      expect(body.taxCategories.every((c) => /^catalog\.tax\./.test(c.labelKey))).toBe(true);
      // Each Market answers its own labels, never another Market's.
      expect(body.taxCategories.map((c) => c.labelKey)).toEqual(
        code === 'ZZ'
          ? ['catalog.tax.zz-standard', 'catalog.tax.zz-reduced', 'catalog.tax.zz-zero']
          : ['catalog.tax.taxable', 'catalog.tax.gst-free'],
      );
      expect(body.categories).toEqual([
        { categoryId: 'c1', parentId: null, names: { en: 'Pantry' } },
      ]);
      expect(typeof body.sellerCanCreateProduct).toBe('boolean');
      expect(body.productStatuses).toEqual(
        expect.arrayContaining(['draft', 'unpublished', 'published']),
      );
      expect(body.productStatuses).not.toContain('discarded');
      expect(body.productStatuses).not.toContain('withdrawn');
      expect(body.offerStatuses).toContain('draft');
      expect(body.offerStatuses).not.toContain('deleted');
      expect(
        logLines.find((l) => l.msg === 'catalog.own-product-options' && l.outcome),
      ).toMatchObject({ outcome: 'ok', marketId: code });
      expect((await get(code, '/catalog/seller/products/options', {})).status).toBe(401);
    });

    it('narrows the product types to what the seller may sell (SEL-12), and offers none on a fault', async () => {
      await boot();
      await seeded(code);
      const all = (await get(code, '/catalog/seller/products/options', sessionOf(code))).body as {
        productTypes: string[];
      };
      expect(allowedAsked).toEqual([SELLER]);
      const [first] = all.productTypes;
      if (first === undefined) throw new Error('the Market offers no product type');

      allowed = new Set([first, 'not-a-market-type']);
      const narrowed = await get(code, '/catalog/seller/products/options', sessionOf(code));
      expect(narrowed.status).toBe(200);
      expect((narrowed.body as { productTypes: string[] }).productTypes).toEqual([first]);

      allowed = new Set();
      const none = await get(code, '/catalog/seller/products/options', sessionOf(code));
      expect((none.body as { productTypes: string[] }).productTypes).toEqual([]);

      allowed = null;
      const fault = await get(code, '/catalog/seller/products/options', sessionOf(code));
      expect(fault.status).toBe(200);
      expect((fault.body as { productTypes: string[] }).productTypes).toEqual([]);
    });

    it('needs a session', async () => {
      await boot();
      await seeded(code);
      expect((await get(code, '/catalog/seller/products', {})).status).toBe(401);
      expect((await get(code, '/catalog/seller/offers', {})).status).toBe(401);
    });

    it('reads an own product and answers another seller’s, a malformed id and a missing one alike', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);

      const own = await get(code, `/catalog/seller/products/${PRODUCT}`, session);
      expect(own.status).toBe(200);
      expect(own.headers['cache-control']).toBe('no-store');
      expect(own.body).toMatchObject({
        productId: PRODUCT,
        maxVariants: expect.any(Number) as number,
        // The Market's own cap (config/markets): AU 2, the test Market ZZ 3.
        maxAxes: code === 'ZZ' ? 3 : 2,
        version: 3,
        form: {
          fields: [],
          categories: [],
          taxCategories: expect.any(Array) as unknown[],
        },
        workingCopy: null,
        published: null,
        pending: null,
        changeRequest: null,
        pausedAt: null,
      });

      // An admin pause shows as the instant it happened (the seller's banner "Mondapac paused this product").
      product = Product.restore({
        ...state(code),
        status: 'published',
        pausedAt: START,
        pausedByAccountId: id<'Account'>(0xa001),
      });
      const paused = await get(code, `/catalog/seller/products/${PRODUCT}`, session);
      expect(paused.status).toBe(200);
      expect(paused.body).toMatchObject({ status: 'published', pausedAt: START.toString() });
      product = Product.restore(state(code));

      changeRequest = {
        revisionId: id<'ProductRevision'>(0xd001),
        revisionNo: 2,
        reasonCode: 'description-claim',
        decidedAt: START,
      };
      const sentBack = await get(code, `/catalog/seller/products/${PRODUCT}`, session);
      expect(sentBack.body).toMatchObject({
        changeRequest: {
          revisionId: id<'ProductRevision'>(0xd001),
          revisionNo: 2,
          reasonCode: 'description-claim',
          decidedAt: START.toString(),
        },
      });
      changeRequest = null;

      product = Product.restore({ ...state(code), ownerSellerId: id<'Seller'>(0xb999) });
      const other = await get(code, `/catalog/seller/products/${PRODUCT}`, session);
      product = null;
      const missing = await get(code, `/catalog/seller/products/${PRODUCT}`, session);
      const malformed = await get(code, '/catalog/seller/products/not-an-id', session);
      for (const answer of [other, missing, malformed]) {
        expect(answer.status).toBe(404);
        expect(answer.body).toEqual({ statusCode: 404, code: 'product.not-found' });
      }
    });

    // The owner, named by identity to its own team.
    const OWN_AUTHOR = { kind: 'member', displayName: 'Owner' };
    it('lists the revisions of an own product, never naming an admin', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      const list = await get(
        code,
        `/catalog/seller/products/${PRODUCT}/revision-history?limit=2`,
        session,
      );
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(list.body).toMatchObject({
        items: [
          { no: 3, by: { kind: 'platform', displayName: null }, actingAs: false },
          { no: 2, by: { kind: 'platform', displayName: null }, actingAs: false },
        ],
        next: 2,
        total: 3,
      });
      const older = await get(
        code,
        `/catalog/seller/products/${PRODUCT}/revision-history?limit=2&before=2`,
        session,
      );
      expect(older.status).toBe(200);
      expect(older.body).toMatchObject({
        items: [
          {
            no: 1,
            by: OWN_AUTHOR,
            reasons: ['name'],
            actingAs: false,
            decision: {
              outcome: 'changes-requested',
              reasonCode: 'photos',
              by: { kind: 'platform', displayName: null },
            },
          },
        ],
        next: null,
        total: 3,
      });
      for (const body of [list.body, older.body]) {
        expect(JSON.stringify(body)).not.toContain(id<'Account'>(0xa0a0));
        expect(JSON.stringify(body)).not.toContain(OWNER);
      }
      const bad = await get(
        code,
        `/catalog/seller/products/${PRODUCT}/revision-history?before=0`,
        session,
      );
      expect(bad.status).toBe(400);
      product = Product.restore({ ...state(code), ownerSellerId: id<'Seller'>(0xb999) });
      const other = await get(
        code,
        `/catalog/seller/products/${PRODUCT}/revision-history`,
        session,
      );
      expect(other.body).toEqual({ statusCode: 404, code: 'product.not-found' });
      const malformed = await get(code, '/catalog/seller/products/nope/revision-history', session);
      expect(malformed.status).toBe(404);
      product = Product.restore({ ...state(code), status: 'withdrawn' });
      const withdrawn = await get(
        code,
        `/catalog/seller/products/${PRODUCT}/revision-history`,
        session,
      );
      expect(withdrawn.body).toEqual({ statusCode: 404, code: 'product.not-found' });
    });

    it('lists and reads Offers, hiding another seller’s and a malformed id', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      offer = offerOf(code);
      listed = { products: [], offers: [offer] };

      const list = await get(code, '/catalog/seller/offers', session);
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({
        items: [{ offerId: offer.state.id, sellerSku: 'SKU-1', status: 'draft', listed: false }],
        nextAfterId: null,
        counts: { draft: 0, pendingFirstPublish: 0, changesNeeded: 0, published: 0 },
      });
      const one = await get(code, `/catalog/seller/offers/${offer.state.id}`, session);
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({
        offerId: offer.state.id,
        description: { en: 'mine' },
        sellUnits: [{ variantId: VARIANT, variantSku: 'SKU-1-A', selling: false }],
        pendingChange: null,
      });

      offer = offerOf(code, id<'Seller'>(0xb999));
      const other = await get(code, `/catalog/seller/offers/${offer.state.id}`, session);
      const malformed = await get(code, '/catalog/seller/offers/not-an-id', session);
      for (const answer of [other, malformed]) {
        expect(answer.status).toBe(404);
        expect(answer.body).toEqual({ statusCode: 404, code: 'offer.not-found' });
      }
    });
  });
});
