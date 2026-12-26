import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { ReviewQueueList } from './review-queue-list.use-case';

// The page numbers of the review queue: two sources in one order, every row reached once in both
// directions however long the queue is, and a deep page loads its own rows only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const ID = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const SELLER = ID(0x2001);

interface Row {
  readonly id: string;
  readonly at: Temporal.Instant;
}
interface Page {
  readonly after: { readonly submittedAt: Temporal.Instant; readonly id: string } | null;
  readonly limit: number;
}
const byPosition = (a: Row, b: Row) =>
  Temporal.Instant.compare(a.at, b.at) || (a.id < b.id ? -1 : 1);

describe.each(['AU', 'ZZ'] as const)('review queue pages in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const context = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ID(0xa1) as never,
        sessionId: ID(0xa2) as never,
        sellerId: null,
      }),
    );
  const check: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };

  // 700 Offers and 613 revisions: past the 1,000 rows where page numbers once stopped. Two rows
  // share each minute, so the id decides between the kinds.
  const start = Temporal.Instant.from('2026-11-01T00:00:00Z');
  const rows = (count: number, base: number): Row[] =>
    Array.from({ length: count }, (_, n) => ({
      id: ID(base + ((n * 7) % count)),
      at: start.add({ minutes: Math.floor(n / 2) }),
    })).sort(byPosition);
  const offers = rows(700, 0x10000);
  const revisions = rows(613, 0x10100);
  const whole = [
    ...offers.map((row) => ({ ...row, kind: 'offer-first-publication' })),
    ...revisions.map((row) => ({ ...row, kind: 'product-revision' })),
  ].sort((a, b) => byPosition(a, b) || (a.kind < b.kind ? -1 : 1));

  let loaded: number;
  let ranks: number[];
  /** Decisions took the rows before the page away after the count. */
  let shrunk = false;
  let empty = false;
  beforeEach(() => {
    shrunk = false;
    empty = false;
  });
  const window = (all: readonly Row[], page: Page): readonly Row[] => {
    const after = page.after;
    const found = (empty ? [] : all)
      .filter(
        (row) => after === null || byPosition(row, { id: after.id, at: after.submittedAt }) > 0,
      )
      .filter((row) => row.id !== after?.id)
      .slice(0, page.limit);
    loaded += found.length;
    return found;
  };

  const build = () =>
    new ReviewQueueList(createUseCaseGate(markets, check), {
      unitOfWork: { run: (_m: MarketContext, work: () => Promise<unknown>) => work() } as never,
      offers: {
        listPendingReview: (_m: MarketContext, page: Page) =>
          Promise.resolve(
            window(offers, page).map((row) => ({
              state: {
                id: row.id,
                version: 1,
                sellerId: SELLER,
                productId: ID(0x1),
                sellerSku: 'SKU',
                conditionCode: 'new',
                description: {},
                handling: null,
                submittedAt: row.at,
              },
            })),
          ),
      } as never,
      ownReader: {
        pendingQueueSellerIds: () => Promise.resolve([]),
        pendingReviewCount: () => Promise.resolve(empty ? 0 : offers.length),
        pendingRevisionCount: () => Promise.resolve(empty ? 0 : revisions.length),
        pendingQueuePositionAt: (
          _m: MarketContext,
          filters: { offers: unknown; revisions: unknown },
          rank: number,
          fromEnd: boolean,
        ) => {
          ranks.push(rank);
          if (shrunk) return Promise.resolve(null);
          const kept = whole.filter((entry) =>
            entry.kind === 'product-revision'
              ? filters.revisions !== null
              : filters.offers !== null,
          );
          const row = kept.at(fromEnd ? -rank : rank - 1);
          return Promise.resolve(row === undefined ? null : { submittedAt: row.at, id: row.id });
        },
        listPendingRevisions: (_m: MarketContext, page: Page) =>
          Promise.resolve(
            window(revisions, page).map((row) => ({
              productId: row.id,
              productVersion: 1,
              sellerId: SELLER,
              productCode: 'P',
              typeCode: 'simple',
              revisionId: row.id,
              revisionNo: 1,
              firstPublication: true,
              sensitiveReasons: [],
              hasImages: false,
              variantGtins: [],
              name: null,
              submittedAt: row.at,
            })),
          ),
        productLabels: () => Promise.resolve([]),
      } as never,
      policy: { locales: () => ({ default: 'en', supported: ['en'] }) } as never,
      sellerNames: { storeNames: () => Promise.resolve(new Map()) },
      storeSearch: { sellersMatching: () => Promise.resolve({ sellerIds: [], capped: false }) },
      gtinRegistry: { duplicatesOf: () => Promise.resolve([]) },
      productApproveProbe: { execute: () => Promise.resolve({ ok: false }) },
      queueFacts: {
        pendingFirstPublicationsWithReasons: () => Promise.resolve([]),
        firstPublicationReasons: () => Promise.resolve(new Map()),
        openTagTypes: () => Promise.resolve(new Map()),
      },
    });

  const page = async (input: Record<string, unknown>) => {
    loaded = 0;
    ranks = [];
    const result = await build().execute(context(), input);
    if (!result.ok) throw new Error(result.error.code);
    return {
      ...result.value,
      ids: result.value.items.map((item) =>
        item.kind === 'product-revision' ? item.productId : item.offerId,
      ),
    };
  };

  it.each([
    ['asc', 'pages'],
    ['desc', 'pages'],
    ['asc', 'prev-next'],
    ['desc', 'prev-next'],
  ] as const)('reaches every row once, %s, with paging %s', async (direction, paging) => {
    const expected = whole.map((row) => row.id);
    if (direction === 'desc') expected.reverse();
    const seen: string[] = [];
    let hasNext = true;
    let number = 0;
    while (hasNext) {
      number += 1;
      const read = await page({ direction, paging, page: number, pageSize: 50 });
      seen.push(...read.ids);
      hasNext = read.hasNext;
      // A page and, with Previous and Next, the one row that says more follow: from each source.
      expect(loaded).toBeLessThanOrEqual(2 * 51);
      // The place of the row before the page is counted from the nearer end.
      expect(Math.max(0, ...ranks)).toBeLessThanOrEqual(1313 / 2 + 1);
    }
    expect(number).toBe(27);
    expect(seen).toEqual(expected);
  });

  it('answers a page past the end with no rows and the total', async () => {
    const read = await page({ paging: 'pages', page: 28, pageSize: 50 });
    expect([read.ids, read.total, read.hasNext, loaded]).toEqual([[], 1313, false, 0]);
  });

  it.each(['asc', 'desc'] as const)(
    'answers no rows, never the first ones again, when the queue got shorter, %s',
    async (direction) => {
      shrunk = true;
      const read = await page({ direction, paging: 'pages', page: 3, pageSize: 50 });
      expect([read.ids, loaded]).toEqual([[], 0]);
    },
  );

  it.each([1, 3])('answers an empty queue with no rows on page %s', async (number) => {
    empty = true;
    const read = await page({ paging: 'pages', page: number, pageSize: 50 });
    expect([read.ids, read.total, read.hasNext]).toEqual([[], 0, false]);
  });

  it('pages one kind to its last row', async () => {
    const read = await page({
      paging: 'pages',
      kind: 'offer-first-publication',
      page: 14,
      pageSize: 50,
    });
    expect(read.ids).toEqual(offers.slice(650).map((row) => row.id));
    expect(read.hasNext).toBe(false);
  });
});
