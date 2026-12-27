import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { PrismaReviewsWorkQueueCountReader } from './prisma-work-queue-count.reader';

// The statements of the reviews seller task (dashboards upgrade, phase 1, PR 6): the session
// seller's published reviews in the caller's Market with no published reply of that seller (the
// seller Reviews list's `unanswered` view), overdue by their publication.

const parsed = parseId<'Seller'>('01990000-0000-7000-8000-0000000000a3');
if (!parsed.ok) throw new Error('bad id');
const SELLER: Id<'Seller'> = parsed.value;
const STALE = Temporal.Instant.from('2026-11-15T01:00:00Z');
const OLDEST = new Date('2026-11-01T20:00:00Z');

describe.each(TEST_MARKETS)('reviews seller task statements in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let calls: { op: string; args: Record<string, unknown> }[];
  let total: number;
  const prisma = {
    tx: () => ({
      reviewsProductReview: {
        aggregate: (args: Record<string, unknown>) => {
          calls.push({ op: 'aggregate', args });
          return Promise.resolve({
            _count: { _all: total },
            _min: {
              publishedAt: total === 0 ? null : OLDEST,
              createdAt: total === 0 ? null : OLDEST,
            },
          });
        },
        count: (args: Record<string, unknown>) => {
          calls.push({ op: 'count', args });
          return Promise.resolve(total === 0 ? 0 : 1);
        },
      },
      reviewsReport: {
        aggregate: (args: Record<string, unknown>) => {
          calls.push({ op: 'report-aggregate', args });
          return Promise.resolve({ _min: { createdAt: total === 0 ? null : OLDEST } });
        },
      },
    }),
  } as unknown as PrismaService;
  const reader = new PrismaReviewsWorkQueueCountReader(prisma);

  beforeEach(() => {
    calls = [];
    total = 3;
  });

  it('counts the unanswered published reviews of the seller', async () => {
    expect(await reader.sellerUnanswered(market, SELLER, STALE)).toEqual({
      count: 3,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const where = {
      marketId: market.marketId,
      sellerId: SELLER,
      status: 'published',
      replies: { none: { sellerId: SELLER, status: 'published' } },
    };
    expect(calls).toEqual([
      { op: 'aggregate', args: { where, _count: { _all: true }, _min: { publishedAt: true } } },
      {
        op: 'count',
        args: { where: { ...where, publishedAt: { lt: new Date(STALE.epochMilliseconds) } } },
      },
    ]);
  });

  it('answers no oldest when nothing waits', async () => {
    total = 0;
    expect(await reader.sellerUnanswered(market, SELLER, STALE)).toEqual({
      count: 0,
      overdue: 0,
      oldestAt: null,
    });
  });

  it('counts the held reviews of the Market, overdue by their creation', async () => {
    expect(await reader.moderationHeld(market, STALE)).toEqual({
      count: 3,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const where = { marketId: market.marketId, status: 'held', checkDueAt: null };
    expect(calls).toEqual([
      { op: 'aggregate', args: { where, _count: { _all: true }, _min: { createdAt: true } } },
      {
        op: 'count',
        args: { where: { ...where, createdAt: { lt: new Date(STALE.epochMilliseconds) } } },
      },
    ]);
  });
});

describe.each(TEST_MARKETS)('reviews reported task statements in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  it('counts reviews once, on the Reported tab condition, overdue by the oldest open report', async () => {
    const calls: Record<string, unknown>[] = [];
    const prisma = {
      tx: () => ({
        reviewsProductReview: {
          count: (args: Record<string, unknown>) => {
            calls.push(args);
            return Promise.resolve(calls.length === 1 ? 4 : 2);
          },
        },
        reviewsReport: {
          aggregate: () => Promise.resolve({ _min: { createdAt: OLDEST } }),
        },
      }),
    } as unknown as PrismaService;
    const reader = new PrismaReviewsWorkQueueCountReader(prisma);
    expect(await reader.moderationReported(market, STALE)).toEqual({
      count: 4,
      overdue: 2,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    expect(calls[0]).toEqual({
      where: {
        marketId: market.marketId,
        status: { in: ['published', 'held', 'hidden'] },
        checkDueAt: null,
        reports: { some: { status: 'open' } },
      },
    });
  });

  it('counts the disputed reviews apart, overdue once their own time has passed', async () => {
    const calls: Record<string, unknown>[] = [];
    let total = 2;
    const prisma = {
      tx: () => ({
        reviewsProductReview: {
          aggregate: (args: Record<string, unknown>) => {
            calls.push(args);
            return Promise.resolve({
              _count: { _all: total },
              _min: { checkDueAt: total === 0 ? null : OLDEST },
            });
          },
          count: (args: Record<string, unknown>) => {
            calls.push(args);
            return Promise.resolve(total === 0 ? 0 : 1);
          },
        },
      }),
    } as unknown as PrismaService;
    const reader = new PrismaReviewsWorkQueueCountReader(prisma);
    expect(await reader.moderationDisputed(market, STALE)).toEqual({
      count: 2,
      overdue: 1,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    expect(calls).toEqual([
      {
        where: { marketId: market.marketId, checkDueAt: { not: null } },
        _count: { _all: true },
        _min: { checkDueAt: true },
      },
      {
        where: {
          marketId: market.marketId,
          checkDueAt: { lt: new Date(STALE.epochMilliseconds) },
        },
      },
    ]);
    total = 0;
    expect(await reader.moderationDisputed(market, STALE)).toEqual({
      count: 0,
      overdue: 0,
      oldestAt: null,
    });
  });
});
