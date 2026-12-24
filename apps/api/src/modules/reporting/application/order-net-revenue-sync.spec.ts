import { err, ok, Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  recordOrderNetRevenue,
  recordPlatformCredits,
  type OrderNetRevenueDependencies,
} from './order-net-revenue-sync';

// The flow of net revenue's writes (net revenue, PR 2.1): the owners are read first, outside any
// unit and at most 100 ids at a time, then recorded in small units; an owner that cannot answer
// stops it with nothing of that batch written.

const NOW = Temporal.Instant.from('2032-05-10T02:00:00Z');
const unavailable = { code: 'reporting.source-unavailable' as const, cause: 'payments down' };

describe.each(['AU', 'ZZ'] as const)('recording net revenue in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'mondapac'), 'system');

  const setup = (failAt = Number.POSITIVE_INFINITY) => {
    const steps: string[] = [];
    let inUnit = false;
    let reads = 0;
    const read = <T>(ids: readonly string[], answer: (id: string) => T) => {
      if (inUnit) throw new Error('an owner was read inside a unit');
      reads += 1;
      steps.push(`read ${String(ids.length)}`);
      return Promise.resolve(reads >= failAt ? err(unavailable) : ok(ids.map(answer)));
    };
    const record = (rows: readonly unknown[]) => {
      if (!inUnit) throw new Error('written outside a unit');
      steps.push(`write ${String(rows.length)}`);
      return Promise.resolve(rows.length);
    };
    const deps = {
      clock: new FixedClock(NOW),
      unitOfWork: {
        run: async (_market: unknown, work: () => Promise<unknown>) => {
          inUnit = true;
          try {
            return await work();
          } finally {
            inUnit = false;
          }
        },
      },
      sources: {
        orders: (_context: unknown, ids: readonly string[]) => read(ids, (id) => ({ id })),
        credits: (_context: unknown, _source: unknown, ids: readonly string[]) =>
          read(ids, (creditId) => ({ creditId })),
      },
      orders: { record: (_market: unknown, rows: readonly unknown[]) => record(rows) },
      credits: {
        record: (_market: unknown, rows: readonly { readonly readAt: Temporal.Instant }[]) => {
          expect(rows.every((row) => row.readAt.equals(NOW))).toBe(true);
          return record(rows);
        },
      },
    } as unknown as OrderNetRevenueDependencies;
    return { deps, steps };
  };
  const ids = (count: number) => Array.from({ length: count }, (_, n) => `id-${String(n)}`);

  it('reads the orders before the unit, each once, and writes them in small units', async () => {
    const { deps, steps } = setup();
    expect(await recordOrderNetRevenue(deps, context, [...ids(130), 'id-0'])).toEqual(
      ok({ orders: 130 }),
    );
    expect(steps).toEqual([
      'read 100',
      ...Array.from({ length: 4 }, () => 'write 25'),
      'read 30',
      'write 25',
      'write 5',
    ]);
  });

  it('does the same for the credits', async () => {
    const { deps, steps } = setup();
    expect(await recordPlatformCredits(deps, context, 'wallet', [...ids(101), 'id-0'])).toEqual(
      ok({ credits: 101 }),
    );
    expect(steps).toEqual(['read 100', 'write 100', 'read 1', 'write 1']);
  });

  it('stops at an owner that cannot answer, and does nothing without an id', async () => {
    const failed = setup(2);
    expect(await recordOrderNetRevenue(failed.deps, context, ids(101))).toEqual(err(unavailable));
    expect(failed.steps.at(-1)).toBe('read 1');
    expect(await recordPlatformCredits(setup(1).deps, context, 'promotions', ids(1))).toEqual(
      err(unavailable),
    );
    const none = setup();
    expect(await recordOrderNetRevenue(none.deps, context, [])).toEqual(ok({ orders: 0 }));
    expect(none.steps).toEqual([]);
  });
});
