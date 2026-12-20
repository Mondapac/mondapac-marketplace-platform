import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import {
  DIET_REVIEW_REPOSITORY,
  DIET_REVIEW_SOURCE_READER,
  type DietReviewFilter,
  type DietReviewProductFacts,
  type DietReviewRepository,
  type DietReviewSourceReader,
} from '../src/modules/catalog/application/ports/diet-review';
import { SELLER_NAMES_READER } from '../src/modules/catalog/application/ports/seller-names.reader';
import { DietReview, type DietReviewState } from '../src/modules/catalog/domain/diet-review';
import { DIET_REVIEW_STATUS } from '../src/modules/catalog/presentation/diet-review.controller';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The Diet review super list routes over HTTP (diet and allergen DA3): the export and the bulk
// approval, with the real guards, controller, gate and use cases, identity's ports and catalog's
// Diet review stores as in-memory fakes. Proved here: the status of each refusal, the OpenAPI
// statuses, CSRF and the closed body of the bulk route, the 50-row bound, the keys (the seeded
// Moderator holds approve; the Viewer view only), the export headers, and that neither the note
// nor a food value reaches the file or a log line.

const START = Temporal.Instant.from('2026-12-19T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const NOTE = 'secret-diet-note-7c2e9a4b1f3d4e8a9b6c';
const INGREDIENTS = 'Rice, canary-ingredient-5d1f';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const MODERATOR = id<'Account'>(0xa001);
const VIEWER = id<'Account'>(0xa002);
const AUTHOR = id<'Account'>(0xa0ff);
const SELLER = id<'Seller'>(0xb020);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

/** Diet review rows in memory: the list keeps the status and the Market only. */
class InMemoryDietReviews implements DietReviewRepository {
  readonly rows = new Map<string, DietReviewState>();
  insert(): Promise<void> {
    return Promise.reject(new Error('not used'));
  }
  save(market: MarketContext, review: DietReview): Promise<boolean> {
    const stored = this.rows.get(review.state.id);
    if (stored === undefined || stored.version !== review.loadedVersion) {
      return Promise.resolve(false);
    }
    this.rows.set(review.state.id, review.state);
    return Promise.resolve(true);
  }
  findOpenByProduct(): Promise<DietReview | null> {
    return Promise.resolve(null);
  }
  findById(market: MarketContext, reviewId: Id<'DietReview'>): Promise<DietReview | null> {
    const state = this.rows.get(reviewId);
    return Promise.resolve(
      state !== undefined && state.marketId === market.marketId ? DietReview.restore(state) : null,
    );
  }
  findManyByIds(market: MarketContext, ids: readonly Id<'DietReview'>[]) {
    return Promise.resolve(
      ids.flatMap((each) => {
        const state = this.rows.get(each);
        return state !== undefined && state.marketId === market.marketId
          ? [DietReview.restore(state)]
          : [];
      }),
    );
  }
  latestDecision(): Promise<null> {
    return Promise.resolve(null);
  }
  #matching(market: MarketContext, filter: DietReviewFilter) {
    return [...this.rows.values()].filter(
      (state) =>
        state.marketId === market.marketId &&
        (filter.status === undefined || state.status === filter.status),
    );
  }
  list(market: MarketContext, page: { offset: number; limit: number }, filter: DietReviewFilter) {
    return Promise.resolve(
      this.#matching(market, filter)
        .slice(page.offset, page.offset + page.limit)
        .map((state) => DietReview.restore(state)),
    );
  }
  count(market: MarketContext, filter: DietReviewFilter): Promise<number> {
    return Promise.resolve(this.#matching(market, filter).length);
  }
  sellerIds(): Promise<readonly Id<'Seller'>[]> {
    return Promise.resolve([SELLER]);
  }
}

const sources: DietReviewSourceReader = {
  published: () => Promise.resolve(null),
  rowFacts: (_market, rows) =>
    Promise.resolve(
      new Map(
        rows.map((row): [Id<'ProductRevision'>, DietReviewProductFacts] => [
          row.revisionId,
          {
            productCode: 'P00000001',
            name: 'Rice crackers',
            attributeValues: {
              'food-diet': ['gluten-free'],
              'food-ingredients': INGREDIENTS,
            },
            authorAccountIds: [AUTHOR],
          },
        ]),
      ),
    ),
};

it('maps every refusal code of the Diet review use cases to its exact status', () => {
  expect(DIET_REVIEW_STATUS).toEqual({
    'validation.failed': 400,
    'diet-review.not-found': 404,
    'diet-review.not-open': 409,
    'conflict.stale': 409,
    'diet-review.own-submission': 403,
    'batch.too-large': 413,
    'access.unavailable': 503,
  });
});

describe('admin Diet review super list routes over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let reviews: InMemoryDietReviews;
  let audits: { action: string }[];
  let logLines: LogLine[];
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
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(DIET_REVIEW_REPOSITORY)
          .useValue(reviews)
          .overrideProvider(DIET_REVIEW_SOURCE_READER)
          .useValue(sources)
          .overrideProvider(SELLER_NAMES_READER)
          .useValue({ storeNames: () => Promise.resolve(new Map([[SELLER, 'Rice Co']])) })
          .overrideProvider(AUDIT_WRITER)
          .useValue({
            record: (_c: unknown, entry: { action: string }) => {
              audits.push(entry);
              return Promise.resolve();
            },
          }),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  function row(code: string, n: number, decided = false): DietReviewState {
    const state: DietReviewState = {
      id: id<'DietReview'>(0x7000 + n),
      marketId: code as MarketId,
      productId: id<'Product'>(0xc000 + n),
      ownerSellerId: SELLER,
      revisionId: id<'ProductRevision'>(0xd000 + n),
      factsHash: `sha256:${'a'.repeat(64)}`,
      status: decided ? 'approved' : 'open',
      reasons: ['legal-claim'],
      openedAt: START.add({ minutes: n }),
      updatedAt: START.add({ minutes: n }),
      decidedAt: decided ? START.add({ minutes: 30 }) : null,
      decidedByAccountId: decided ? MODERATOR : null,
      rejectReason: null,
      note: decided ? NOTE : null,
      version: decided ? 2 : 1,
    };
    reviews.rows.set(state.id, state);
    return state;
  }

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'review-0001'), {});
    const marketId = code as AccountState['marketId'];
    const seedRole = (seedCode: string) =>
      [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
      )!.id;
    let n = 0;
    const admin = (accountId: Id<'Account'>, label: string, roleId: Id<'Role'>) => {
      n += 1;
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
    };
    admin(MODERATOR, 'moderator', seedRole('catalogue-moderator'));
    admin(VIEWER, 'viewer', seedRole('viewer'));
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

  const base = (code: string) => ({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
  const get = (code: string, path: string, session: Record<string, string>) =>
    http()
      .get(`/catalog/admin/diet-reviews${path}`)
      .set({ ...base(code), cookie: session.cookie! });
  const post = (code: string, path: string, session: Record<string, string>, payload?: unknown) =>
    http()
      .post(`/catalog/admin/diet-reviews${path}`)
      .set({ ...base(code), ...session })
      .send(payload ?? {});

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START.add({ hours: 1 }));
    reviews = new InMemoryDietReviews();
    audits = [];
  });
  afterEach(async () => {
    await app?.close();
  });

  it('documents the routes and their error codes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    const root = '/catalog/admin/diet-reviews';
    const routes: [string, string, string[]][] = [
      [root, 'get', ['200', '400', '401', '403', '503']],
      [`${root}/export`, 'get', ['200', '400', '401', '403', '413', '503']],
      [`${root}/bulk-approve`, 'post', ['200', '400', '401', '403', '413', '415', '503']],
    ];
    for (const [path, method, statuses] of routes) {
      const responses = document.paths[path]?.[method]?.responses;
      for (const status of statuses)
        expect([path, method, responses]).toEqual([
          path,
          method,
          expect.objectContaining({ [status]: expect.anything() as unknown }),
        ]);
    }
  }, 30_000);

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('answers the seller options and the search flag on the list', async () => {
      await boot();
      await seeded(code);
      row(code, 1);
      const response = await get(code, '', sessionOf(code, VIEWER, 1));
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        totalOpen: 1,
        searchCapped: false,
        sellers: [{ sellerId: SELLER, storeName: 'Rice Co' }],
        sellersCapped: false,
      });
    });

    it('exports with attachment headers, no-store and nosniff, never the note or a food value', async () => {
      await boot();
      await seeded(code);
      const decided = row(code, 1, true);
      const response = await get(code, '/export?status=all', sessionOf(code, VIEWER, 1)).buffer(
        true,
      );
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="diet-reviews-2026-12-19.csv"',
      );
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      const text = response.text;
      expect(text).toContain(decided.id);
      expect(text).toContain('Rice crackers');
      expect(text).not.toContain(NOTE);
      expect(text).not.toContain('canary-ingredient');
      expect(text).not.toContain('gluten-free');
      expect(JSON.stringify(logLines)).not.toContain(NOTE);
      const bad = await get(code, '/export?format=pdf', sessionOf(code, VIEWER, 2));
      expect(bad.status).toBe(400);
    });

    it('approves in bulk with the session CSRF token, closed body, 50 rows and the approve key', async () => {
      await boot();
      await seeded(code);
      const open = row(code, 1);
      const decided = row(code, 2, true);
      const moderator = sessionOf(code, MODERATOR, 1);
      const items = [
        { id: open.id, version: 1 },
        { id: decided.id, version: 2 },
      ];
      const noCsrf = await http()
        .post('/catalog/admin/diet-reviews/bulk-approve')
        .set({ ...base(code), cookie: moderator.cookie })
        .send({ items });
      expect(noCsrf.status).toBe(403);
      expect((noCsrf.body as { code: string }).code).toBe('request.csrf');
      expect((await post(code, '/bulk-approve', moderator, { items, note: 'x' })).status).toBe(400);
      const many = Array.from({ length: 51 }, (_, n) => ({
        id: id<'DietReview'>(0x8000 + n),
        version: 1,
      }));
      expect((await post(code, '/bulk-approve', moderator, { items: many })).status).toBe(413);
      expect(
        (await post(code, '/bulk-approve', sessionOf(code, VIEWER, 2), { items })).status,
      ).toBe(403);
      const decisions = () =>
        audits.map((entry) => entry.action).filter((action) => action.includes('diet-review'));
      expect(decisions()).toEqual([]);
      const done = await post(code, '/bulk-approve', moderator, { items });
      expect(done.status).toBe(200);
      expect(done.body).toEqual({
        counts: { done: 1, skipped: 1, failed: 0 },
        results: [
          { id: open.id, outcome: 'done', name: 'Rice crackers' },
          {
            id: decided.id,
            outcome: 'skipped',
            reason: 'diet-review.not-open',
            name: 'Rice crackers',
          },
        ],
      });
      expect(decisions()).toEqual(['catalog.product.diet-review-approved']);
      expect(reviews.rows.get(open.id)).toMatchObject({ status: 'approved', version: 2 });
      expect(
        logLines.find((line) => line.msg === 'catalog.admin-diet-reviews-bulk-approve'),
      ).toMatchObject({ marketId: code });
    });
  });
});
