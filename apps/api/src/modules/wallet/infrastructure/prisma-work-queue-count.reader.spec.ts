import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { PrismaWalletWorkQueueCountReader } from './prisma-work-queue-count.reader';

// The statements of the wallet work-queue count: pending, not expired, overdue by when
// it was asked for.

const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const OLDEST = new Date('2026-11-18T00:00:00Z');
const date = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);

describe.each(TEST_MARKETS)('wallet work-queue count statements in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const reader = (total: number, calls: unknown[]) =>
    new PrismaWalletWorkQueueCountReader({
      tx: () => {
        const table = (oldest: Date) => ({
          aggregate: (args: unknown) => {
            calls.push(args);
            return Promise.resolve({
              _count: { _all: total },
              _min: { requestedAt: total === 0 ? null : oldest },
            });
          },
          count: (args: unknown) => {
            calls.push(args);
            return Promise.resolve(total === 0 ? 0 : 1);
          },
        });
        return {
          walletAdminCreditRequest: table(new Date('2026-11-20T00:00:00Z')),
          walletCreditSettlementRequest: table(OLDEST),
        };
      },
    } as unknown as PrismaService);

  it('counts the open credit requests and settlements and the overdue ones among them', async () => {
    const calls: unknown[] = [];
    expect(await reader(3, calls).creditRequests(market, NOW, STALE)).toEqual({
      count: 6,
      overdue: 2,
      oldestAt: Temporal.Instant.from(OLDEST.toISOString()),
    });
    const where = { marketId: market.marketId, status: 'pending', expiresAt: { gt: date(NOW) } };
    const statements = [
      { where, _count: { _all: true }, _min: { requestedAt: true } },
      { where: { ...where, requestedAt: { lt: date(STALE) } } },
    ];
    expect(calls).toEqual([...statements, ...statements]);
  });

  it('answers an empty queue without an oldest time', async () => {
    expect(await reader(0, []).creditRequests(market, NOW, STALE)).toEqual({
      count: 0,
      overdue: 0,
      oldestAt: null,
    });
  });
});
