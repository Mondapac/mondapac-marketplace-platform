import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { productWithWarnedPhoto, warnedQualityOfShownPhoto } from './photo-attention.where';
import { PrismaCatalogWorkQueueCountReader } from './prisma-work-queue-count.reader';

// The statements of the catalog work-queue counts (dashboards upgrade, phase 1): each count's
// where clause is its list's (status, scope, Market), overdue is strictly before the age limit on
// the column the list sorts by, and the answer is built from the aggregate. The database spec runs
// the same statements against PostgreSQL.

const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const OLDEST = new Date('2026-11-18T00:00:00Z');

describe.each(TEST_MARKETS)('catalog work-queue count statements in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let calls: { model: string; op: string; args: Record<string, unknown> }[];
  let min: Record<string, Date | null>;
  let total: number;
  let overdueCount: number;
  const delegate = (model: string) => ({
    aggregate: (args: Record<string, unknown>) => {
      calls.push({ model, op: 'aggregate', args });
      return Promise.resolve({ _count: { _all: total }, _min: min });
    },
    count: (args: Record<string, unknown>) => {
      calls.push({ model, op: 'count', args });
      return Promise.resolve(overdueCount);
    },
    groupBy: (args: Record<string, unknown>) => {
      calls.push({ model, op: 'groupBy', args });
      return Promise.resolve([
        { groupKey: 'a', _min: { detectedAt: OLDEST } },
        { groupKey: 'b', _min: { detectedAt: new Date('2026-11-21T00:00:00Z') } },
      ]);
    },
  });
  const prisma = {
    tx: () => ({
      catalogOffer: delegate('offer'),
      catalogOfferTag: delegate('tag'),
      catalogProduct: delegate('product'),
      catalogBrandMergeCandidate: delegate('brandMerge'),
      catalogCategoryProposal: delegate('proposal'),
      catalogProductImageQuality: delegate('quality'),
      catalogOfferPendingChange: delegate('offerChanges'),
      catalogOfferPostReview: delegate('offerPostReviews'),
      catalogProductDietReview: delegate('dietReviews'),
    }),
  } as unknown as PrismaService;
  const reader = new PrismaCatalogWorkQueueCountReader(prisma);

  beforeEach(() => {
    calls = [];
    total = 3;
    overdueCount = 1;
  });

  it('counts the active tags of every type past their validity end, each one overdue', async () => {
    min = { validUntil: OLDEST };
    expect(await reader.claimsWithoutCertificate(market, NOW)).toEqual({
      count: 3,
      overdue: 3,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    expect(calls).toEqual([
      {
        model: 'tag',
        op: 'aggregate',
        args: {
          where: {
            marketId: market.marketId,
            status: 'active',
            validUntil: { lt: new Date(NOW.epochMilliseconds) },
          },
          _count: { _all: true },
          _min: { validUntil: true },
        },
      },
    ]);
  });

  it.each([
    ['offerChanges', 'pending', 'submittedAt'],
    ['offerPostReviews', 'open', 'openedAt'],
    ['dietReviews', 'open', 'openedAt'],
  ] as const)('counts %s in status %s, by %s', async (method, status, column) => {
    min = { [column]: OLDEST };
    expect(await reader[method](market, NOW, STALE)).toEqual({
      count: 3,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const where = { marketId: market.marketId, status };
    expect(calls).toEqual([
      {
        model: method,
        op: 'aggregate',
        args: { where, _count: { _all: true }, _min: { [column]: true } },
      },
      {
        model: method,
        op: 'count',
        args: { where: { ...where, [column]: { lt: new Date(STALE.epochMilliseconds) } } },
      },
    ]);
  });

  it('counts the Offers pending first publication, by submission', async () => {
    min = { submittedAt: OLDEST };
    expect(await reader.pendingOffers(market, NOW, STALE)).toEqual({
      count: 3,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const where = { marketId: market.marketId, status: 'pending-first-publish' };
    expect(calls).toEqual([
      {
        model: 'offer',
        op: 'aggregate',
        args: { where, _count: { _all: true }, _min: { submittedAt: true } },
      },
      {
        model: 'offer',
        op: 'count',
        args: { where: { ...where, submittedAt: { lt: new Date(STALE.epochMilliseconds) } } },
      },
    ]);
  });

  it("counts the sellers' pending revisions only (scope SELLER), by pending submission", async () => {
    min = { pendingSubmittedAt: OLDEST };
    await reader.pendingRevisions(market, NOW, STALE);
    const where = { marketId: market.marketId, scope: 'SELLER', pendingRevisionId: { not: null } };
    expect(calls.map((c) => c.args)).toEqual([
      { where, _count: { _all: true }, _min: { pendingSubmittedAt: true } },
      { where: { ...where, pendingSubmittedAt: { lt: new Date(STALE.epochMilliseconds) } } },
    ]);
  });

  it('counts the pending category proposals of the Market, by creation', async () => {
    min = { createdAt: OLDEST };
    await reader.categoryProposals(market, NOW, STALE);
    const where = { marketId: market.marketId, status: 'pending' };
    expect(calls.map((c) => c.args)).toEqual([
      { where, _count: { _all: true }, _min: { createdAt: true } },
      { where: { ...where, createdAt: { lt: new Date(STALE.epochMilliseconds) } } },
    ]);
  });

  it('counts the open brand merge groups (not brands), overdue by their first detection', async () => {
    expect(await reader.brandMerges(market, NOW, STALE)).toEqual({
      count: 2,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    expect(calls).toEqual([
      {
        model: 'brandMerge',
        op: 'groupBy',
        args: { by: ['groupKey'], where: { status: 'open' }, _min: { detectedAt: true } },
      },
    ]);
  });

  it('counts the shown products with a warned photo as the product list filter does, overdue by the check', async () => {
    min = { checkedAt: OLDEST };
    overdueCount = 2;
    expect(await reader.photosNeedAttention(market, NOW, STALE)).toEqual({
      count: 2,
      overdue: 2,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const stale = new Date(STALE.epochMilliseconds);
    expect(calls).toEqual([
      {
        model: 'product',
        op: 'count',
        args: { where: { marketId: market.marketId, ...productWithWarnedPhoto() } },
      },
      {
        model: 'product',
        op: 'count',
        args: { where: { marketId: market.marketId, ...productWithWarnedPhoto(stale) } },
      },
      {
        model: 'quality',
        op: 'aggregate',
        args: {
          where: { marketId: market.marketId, ...warnedQualityOfShownPhoto() },
          _min: { checkedAt: true },
        },
      },
    ]);
    // Only the published version of a published, not paused product; only clean, warned photos
    // that no admin marked Looks fine (photo studio 3d-2).
    expect(productWithWarnedPhoto(stale)).toEqual({
      status: 'published',
      pausedAt: null,
      publishedRevision: {
        is: {
          images: {
            some: {
              image: {
                state: 'clean',
                looksFine: { none: {} },
                quality: {
                  some: { NOT: { flags: { isEmpty: true } }, checkedAt: { lt: stale } },
                },
              },
            },
          },
        },
      },
    });
    // The oldest check reads the same photos: warned, clean, unmarked, of a shown version.
    expect(warnedQualityOfShownPhoto()).toMatchObject({
      image: { state: 'clean', looksFine: { none: {} } },
    });
  });

  it('answers no oldest for an empty queue', async () => {
    total = 0;
    overdueCount = 0;
    min = { submittedAt: null };
    expect(await reader.pendingOffers(market, NOW, STALE)).toEqual({
      count: 0,
      overdue: 0,
      oldestAt: null,
    });
  });
});
