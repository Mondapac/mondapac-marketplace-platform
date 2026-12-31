import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { Prisma } from '../../generated/prisma/client';
import { NamedStatementRefusedError } from '../unit-of-work/errors';
import {
  owedToSellersStatement,
  isApprovedStatement,
  lockStockItemsStatement,
  lockTimeoutStatement,
  MAX_LOCKED_NET_REVENUE_ORDERS,
  MAX_LOCKED_STOCK_ITEMS,
  runNamedStatement,
  type RawRunner,
} from './named-statements';

// P 4.2: the closed list of named raw statements, with a fake runner (no database). The
// statement text is read from the Sql object the runner receives.

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function runnerAnswering(rows: unknown[]) {
  const seen: Prisma.Sql[] = [];
  const runner: RawRunner = {
    query: (statement) => {
      seen.push(statement);
      return Promise.resolve(rows);
    },
    execute: () => Promise.resolve(0),
  };
  return { runner, seen };
}

const rowOf = (id: string) => ({
  id,
  offer_id: ID(900),
  variant_id: ID(901),
  source_id: ID(902),
  seller_id: ID(903),
  on_hand: 4,
  retired_at: null,
  version: 2,
});

describe.each(['AU', 'ZZ'] as const)('inventory.lock-stock-items in market %s', (code) => {
  const market = testMarketContext(code, 'mondapac');

  it('binds the unit’s Market and tenant first, never the caller’s, and locks in id order', async () => {
    const { runner, seen } = runnerAnswering([rowOf(ID(1)), rowOf(ID(2))]);

    const rows = await runNamedStatement(runner, market, 'inventory.lock-stock-items', {
      ids: [ID(2), ID(1), ID(2)],
    });

    expect(rows.map((row) => row.id)).toEqual([ID(1), ID(2)]);
    expect(rows[0]).toEqual({
      id: ID(1),
      offerId: ID(900),
      variantId: ID(901),
      sourceId: ID(902),
      sellerId: ID(903),
      onHand: 4,
      retiredAt: null,
      version: 2,
    });
    expect(seen).toHaveLength(1);
    const statement = seen[0]!;
    expect(isApprovedStatement({ operation: '$queryRaw', args: statement }, market)).toBe(true);
    expect(statement.values).toEqual([market.marketId, market.tenantId, [ID(2), ID(1)]]);
    expect(statement.sql).toMatch(
      /s\.market_id = \?\s+AND s\.tenant_id = \?\s+AND s\.id = ANY\(\?::uuid\[\]\)/u,
    );
    expect(statement.sql).toMatch(/ORDER BY s\.id\s+FOR NO KEY UPDATE OF s$/u);
  });

  it.each([
    ['ids-empty', []],
    ['ids-too-many', Array.from({ length: MAX_LOCKED_STOCK_ITEMS + 1 }, (_, n) => ID(n + 1))],
    ['ids-malformed', ['not-a-uuid']],
    ['ids-malformed', ['ABCDEF00-0000-4000-8000-000000000001']],
    ['ids-malformed', [`${ID(1)}'; DROP TABLE x; --`]],
    ['ids-malformed', [42 as never]],
  ])('refuses the input %s before any statement is sent', async (reason, ids) => {
    const { runner, seen } = runnerAnswering([]);

    await expect(
      runNamedStatement(runner, market, 'inventory.lock-stock-items', { ids }),
    ).rejects.toEqual(
      new NamedStatementRefusedError('inventory.lock-stock-items', reason as never),
    );
    expect(seen).toHaveLength(0);
  });

  it('refuses a list that is not an array', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'inventory.lock-stock-items', { ids: 'x' as never }),
    ).rejects.toEqual(
      new NamedStatementRefusedError('inventory.lock-stock-items', 'ids-malformed'),
    );
  });

  it('accepts exactly the cap, counting duplicates once', async () => {
    const ids = Array.from({ length: MAX_LOCKED_STOCK_ITEMS }, (_, n) => ID(n + 1));
    const { runner } = runnerAnswering(ids.map(rowOf));

    const rows = await runNamedStatement(runner, market, 'inventory.lock-stock-items', {
      ids: [...ids, ID(1)],
    });

    expect(rows).toHaveLength(MAX_LOCKED_STOCK_ITEMS);
  });

  it('fails when fewer rows come back than distinct ids (another Market’s id, or a bug)', async () => {
    const { runner } = runnerAnswering([rowOf(ID(1))]);

    await expect(
      runNamedStatement(runner, market, 'inventory.lock-stock-items', { ids: [ID(1), ID(2)] }),
    ).rejects.toEqual(new NamedStatementRefusedError('inventory.lock-stock-items', 'rows-missing'));
  });

  it('does not put an id in the error', async () => {
    const { runner } = runnerAnswering([]);
    let message = '';
    try {
      await runNamedStatement(runner, market, 'inventory.lock-stock-items', { ids: [ID(7)] });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain(ID(7));
  });
});

describe.each(['AU', 'ZZ'] as const)(
  'the guard’s recognition of raw statements, unit of %s',
  (code) => {
    const market = testMarketContext(code, 'mondapac');
    const otherCode = code === 'AU' ? 'ZZ' : 'AU';
    const lock = (marketId: string, tenantId: string) =>
      lockStockItemsStatement({ marketId, tenantId } as never, [ID(1)]);

    it('recognises the lock statement only with the unit’s Market and tenant', () => {
      const own = lock(market.marketId, market.tenantId);
      expect(isApprovedStatement({ operation: '$queryRaw', args: own }, market)).toBe(true);
      for (const forged of [lock(otherCode, market.tenantId), lock(market.marketId, 'other')]) {
        expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
      }
    });

    it('recognises each text for its own operation only', () => {
      const own = lock(market.marketId, market.tenantId);
      const timeout = lockTimeoutStatement(100);
      expect(isApprovedStatement({ operation: '$executeRaw', args: own }, market)).toBe(false);
      expect(isApprovedStatement({ operation: '$queryRaw', args: timeout }, market)).toBe(false);
      expect(isApprovedStatement({ operation: '$executeRaw', args: timeout }, market)).toBe(true);
      for (const operation of ['$queryRawUnsafe', '$executeRawUnsafe', '$queryRawTyped']) {
        expect(isApprovedStatement({ operation, args: own }, market)).toBe(false);
        expect(isApprovedStatement({ operation, args: timeout }, market)).toBe(false);
      }
    });

    it.each([
      "SET LOCAL lock_timeout = '3001ms'",
      "SET LOCAL lock_timeout = '0ms'",
      "SET LOCAL lock_timeout = '100ms'; SELECT 1",
      "SET LOCAL statement_timeout = '100ms'",
      "SET lock_timeout = '100ms'",
      'SELECT 1',
    ])('refuses the text %s', (text) => {
      expect(
        isApprovedStatement({ operation: '$executeRaw', args: Prisma.raw(text) }, market),
      ).toBe(false);
    });

    it('refuses the lock text with changed SQL or an extra parameter', () => {
      const own = lock(market.marketId, market.tenantId);
      const altered = Prisma.raw(own.sql.replace('FOR NO KEY UPDATE', 'FOR UPDATE'));
      expect(isApprovedStatement({ operation: '$queryRaw', args: altered }, market)).toBe(false);
      expect(
        isApprovedStatement(
          { operation: '$queryRaw', args: { sql: own.sql, values: [...own.values, 'x'] } },
          market,
        ),
      ).toBe(false);
    });

    it.each([null, undefined, 'SELECT 1', 42, [], {}, { sql: 1, values: [] }])(
      'refuses the argument %j',
      (args) => {
        expect(isApprovedStatement({ operation: '$queryRaw', args }, market)).toBe(false);
        expect(isApprovedStatement({ operation: '$executeRaw', args }, market)).toBe(false);
      },
    );
  },
);

describe('lockTimeoutStatement', () => {
  it('builds the fixed text with the checked number', () => {
    const statement = lockTimeoutStatement(250);
    expect(statement.sql).toBe("SET LOCAL lock_timeout = '250ms'");
  });

  it.each([0, -1, 3001, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %s, because SET takes no parameter and the number is part of the text',
    (milliseconds) => {
      expect(() => lockTimeoutStatement(milliseconds)).toThrow(RangeError);
    },
  );
});

describe('certification.share-pending-submission', () => {
  const market = testMarketContext('AU', 'default');
  const other = testMarketContext('ZZ', 'default');

  it('shares the root of a pending submission in the unit Market only', async () => {
    const { runner, seen } = runnerAnswering([{ id: ID(9) }]);
    const rows = await runNamedStatement(runner, market, 'certification.share-pending-submission', {
      submissionId: ID(1),
    });
    expect(rows).toEqual([{ certificateId: ID(9) }]);
    expect(seen[0]!.sql).toContain('FOR SHARE OF c');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(1)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
  });

  it('refuses a malformed submission id', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'certification.share-pending-submission', {
        submissionId: 'x; DROP TABLE',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)(
  'certification.share-type and certification.share-issuer in market %s',
  (code) => {
    const market = testMarketContext(code, 'default');
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

    it('shares a type row in the unit Market only and answers its status', async () => {
      const { runner, seen } = runnerAnswering([{ status: 'inactive' }]);
      const rows = await runNamedStatement(runner, market, 'certification.share-type', {
        typeId: ID(3),
      });
      expect(rows).toEqual([{ status: 'inactive' }]);
      expect(seen[0]!.sql).toContain('FOR SHARE OF t');
      expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(3)]);
      const request = { operation: '$queryRaw', args: seen[0] };
      expect(isApprovedStatement(request, market)).toBe(true);
      expect(isApprovedStatement(request, other)).toBe(false);
    });

    it('shares an issuer row in the unit Market only and answers its state and type', async () => {
      const { runner, seen } = runnerAnswering([{ state: 'closed-to-new', type_id: ID(3) }]);
      const rows = await runNamedStatement(runner, market, 'certification.share-issuer', {
        issuerId: ID(4),
      });
      expect(rows).toEqual([{ state: 'closed-to-new', typeId: ID(3) }]);
      expect(seen[0]!.sql).toContain('FOR SHARE OF i');
      expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(4)]);
      const request = { operation: '$queryRaw', args: seen[0] };
      expect(isApprovedStatement(request, market)).toBe(true);
      expect(isApprovedStatement(request, other)).toBe(false);
    });

    it('refuses a malformed id', async () => {
      const { runner } = runnerAnswering([]);
      await expect(
        runNamedStatement(runner, market, 'certification.share-type', { typeId: 'x' }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
      await expect(
        runNamedStatement(runner, market, 'certification.share-issuer', { issuerId: '1 OR 1=1' }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    });
  },
);

describe.each(['AU', 'ZZ'] as const)('engagement.lock-account in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it.each([
    ['shared', 'pg_advisory_xact_lock_shared('],
    ['exclusive', 'pg_advisory_xact_lock('],
  ] as const)(
    'takes the %s account lock keyed on the unit Market and tenant',
    async (mode, call) => {
      const { runner, seen } = runnerAnswering([{ locked: true }]);
      const rows = await runNamedStatement(runner, market, 'engagement.lock-account', {
        accountId: ID(5),
        mode,
      });
      expect(rows).toEqual([{ locked: true }]);
      expect(seen[0]!.sql).toContain(call);
      expect(seen[0]!.sql).toContain('1701::int4');
      expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
      const request = { operation: '$queryRaw', args: seen[0] };
      expect(isApprovedStatement(request, market)).toBe(true);
      expect(isApprovedStatement(request, other)).toBe(false);
      expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
      const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
      expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
    },
  );

  it('refuses a malformed account id or mode, and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'engagement.lock-account', {
        accountId: "x' OR '1",
        mode: 'shared',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'engagement.lock-account', {
        accountId: ID(5),
        mode: 'update' as never,
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'engagement.lock-account', {
        accountId: ID(5),
        mode: 'exclusive',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('commission-payouts locks in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('locks a dispute case row FOR UPDATE, keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ dispute_id: ID(5) }]);
    const rows = await runNamedStatement(runner, market, 'commission-payouts.lock-dispute-case', {
      disputeId: ID(5),
    });
    expect(rows).toEqual([{ disputeId: ID(5) }]);
    expect(seen[0]!.sql).toContain('FOR UPDATE OF c');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('takes the seller order advisory lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'commission-payouts.lock-seller-order', {
      sellerOrderId: ID(6),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1702::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(6)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
  });

  it('locks every payout cursor in seller id order, keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: 3 }]);
    const name = 'commission-payouts.lock-payout-cursors';
    expect(await runNamedStatement(runner, market, name, {})).toEqual([{ locked: 3 }]);
    expect(seen[0]!.sql).toMatch(/ORDER BY c\.seller_id\s+FOR UPDATE OF c/);
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    await expect(
      runNamedStatement(runnerAnswering([]).runner, market, name, {}),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });

  it('takes the seller rewards advisory lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'commission-payouts.lock-seller-rewards', {
      sellerId: ID(7),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1715::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(7)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
  });

  it('reads the commission outside payouts in the unit Market and tenant only', async () => {
    const name = 'commission-payouts.commission-outside';
    const { runner, seen } = runnerAnswering([{ seller_order_id: ID(3) }]);
    const params = { sellerId: ID(2), currency: 'AUD', limit: 1000 };
    expect(await runNamedStatement(runner, market, name, params)).toEqual([
      { sellerOrderId: ID(3) },
    ]);
    const { sql, values } = seen[0]!;
    const own = [market.marketId, market.tenantId];
    expect(values).toEqual([...own, ID(2), 'AUD', ...own, ...own, 1000]);
    const approved = (changed: readonly unknown[], target = market) =>
      isApprovedStatement({ operation: '$queryRaw', args: { sql, values: changed } }, target);
    expect(approved(values)).toBe(true);
    expect(approved(values, other)).toBe(false);
    for (const [index, forged] of [
      [2, 'x'],
      [3, 'aud'],
      [4, other.marketId],
      [7, 'another'],
      [8, 1001],
    ] as const) {
      expect(approved(values.map((value, n) => (n === index ? forged : value)))).toBe(false);
    }
    for (const wrong of [{ limit: 1001 }, { sellerId: 'x' }, { currency: 'A' }]) {
      await expect(
        runNamedStatement(runner, market, name, { ...params, ...wrong }),
      ).rejects.toBeInstanceOf(RangeError);
    }
  });

  it('reads the due returns of commission in the unit Market and tenant only', async () => {
    const name = 'commission-payouts.due-commission-returns';
    const row = { refund_id: ID(1), seller_id: ID(2), seller_order_id: ID(3), attempts: 1 };
    const { runner, seen } = runnerAnswering([row]);
    const params = {
      now: '2026-12-27T15:30:00.000Z',
      createdBefore: '2026-11-29T15:30:00.000Z',
      limit: 20,
    };
    expect(await runNamedStatement(runner, market, name, params)).toEqual([
      { refundId: ID(1), sellerId: ID(2), sellerOrderId: ID(3), attempts: 1 },
    ]);
    const { sql, values } = seen[0]!;
    const own = [market.marketId, market.tenantId];
    expect(values).toEqual([...own, params.now, params.createdBefore, ...own, params.limit]);
    const approved = (changed: readonly unknown[], target = market) =>
      isApprovedStatement({ operation: '$queryRaw', args: { sql, values: changed } }, target);
    expect(approved(values)).toBe(true);
    expect(approved(values, other)).toBe(false);
    for (const [index, forged] of [
      [2, 'now()'],
      [3, 0],
      [4, other.marketId],
      [5, 'another'],
      [6, 101],
    ] as const) {
      expect(approved(values.map((value, n) => (n === index ? forged : value)))).toBe(false);
    }
    for (const wrong of [{ limit: 101 }, { limit: 0 }, { now: 'yesterday' }]) {
      await expect(
        runNamedStatement(runner, market, name, { ...params, ...wrong }),
      ).rejects.toBeInstanceOf(RangeError);
    }
  });

  it('refuses a malformed id, and a missing advisory row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'commission-payouts.lock-dispute-case', {
        disputeId: "x' OR '1",
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'commission-payouts.lock-seller-order', {
        sellerOrderId: 'x',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'commission-payouts.lock-seller-order', {
        sellerOrderId: ID(6),
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'commission-payouts.lock-seller-rewards', {
        sellerId: 'x',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'commission-payouts.lock-seller-rewards', {
        sellerId: ID(7),
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('reviews.lock-account in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive account lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'reviews.lock-account', {
      accountId: ID(5),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1703::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed account id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'reviews.lock-account', { accountId: "x' OR '1" }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'reviews.lock-account', { accountId: ID(5) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('shipping.lock-courier-invoices in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive lock of one fleet keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'shipping.lock-courier-invoices', {
      fleet: 'uber_direct',
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1713::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, 'uber_direct']);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed fleet and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    for (const fleet of ["x' OR '1", 'uber_direct']) {
      await expect(
        runNamedStatement(runner, market, 'shipping.lock-courier-invoices', { fleet }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
  });
});

describe.each(['AU', 'ZZ'] as const)('settings.lock-page in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive page lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'settings.lock-page', {
      page: 'order-acceptance',
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1708::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, 'order-acceptance']);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a page not on the list and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'settings.lock-page', {
        page: 'offer-review' as 'order-acceptance',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'settings.lock-page', { page: 'order-acceptance' }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('settings.lock-connection in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive lock of one service in the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'settings.lock-connection', {
      service: 'abn-lookup',
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1716::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, 'abn-lookup']);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed service and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    for (const service of ["x' OR '1", 'abn-lookup']) {
      await expect(
        runNamedStatement(runner, market, 'settings.lock-connection', { service }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
  });
});

describe.each(['AU', 'ZZ'] as const)('sellers.lock-service-area-set in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it.each([
    ['exclusive', 'pg_advisory_xact_lock('],
    ['shared', 'pg_advisory_xact_lock_shared('],
  ] as const)(
    'takes the %s area-set lock keyed on the unit Market and tenant',
    async (mode, fn) => {
      const { runner, seen } = runnerAnswering([{ locked: true }]);
      const rows = await runNamedStatement(runner, market, 'sellers.lock-service-area-set', {
        mode,
      });
      expect(rows).toEqual([{ locked: true }]);
      expect(seen[0]!.sql).toContain(fn);
      expect(seen[0]!.sql).toContain('1710::int4');
      expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
      const request = { operation: '$queryRaw', args: seen[0] };
      expect(isApprovedStatement(request, market)).toBe(true);
      expect(isApprovedStatement(request, other)).toBe(false);
      expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
      const extra = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, 'x'] };
      expect(isApprovedStatement({ operation: '$queryRaw', args: extra }, market)).toBe(false);
    },
  );

  it('refuses another mode and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'sellers.lock-service-area-set', {
        mode: 'update' as 'shared',
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'sellers.lock-service-area-set', { mode: 'shared' }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('languages.lock-translation-sync in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive sync lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'languages.lock-translation-sync', {});
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1709::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
  });

  it('refuses a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'languages.lock-translation-sync', {}),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)(
  'commission-payouts.lock-category-differences in market %s',
  (code) => {
    const market = testMarketContext(code, 'default');
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

    it('takes the exclusive lock keyed on the unit Market and tenant', async () => {
      const { runner, seen } = runnerAnswering([{ locked: true }]);
      const name = 'commission-payouts.lock-category-differences';
      const rows = await runNamedStatement(runner, market, name, {});
      expect(rows).toEqual([{ locked: true }]);
      expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
      expect(seen[0]!.sql).toContain('1717::int4');
      expect(seen[0]!.sql).toContain(":category-differences'");
      expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
      const request = { operation: '$queryRaw', args: seen[0] };
      expect(isApprovedStatement(request, market)).toBe(true);
      expect(isApprovedStatement(request, other)).toBe(false);
      expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    });

    it('refuses a missing row', async () => {
      const { runner } = runnerAnswering([]);
      await expect(
        runNamedStatement(runner, market, 'commission-payouts.lock-category-differences', {}),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    });
  },
);

describe.each(['AU', 'ZZ'] as const)('blog.lock-categories in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive category-tree lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'blog.lock-categories', {});
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1711::int4');
    expect(seen[0]!.sql).toContain(":blog-categories'");
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
  });

  it('refuses a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'blog.lock-categories', {}),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('blog.lock-tags in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive tags lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'blog.lock-tags', {});
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1712::int4');
    expect(seen[0]!.sql).toContain(":blog-tags'");
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
  });

  it('refuses a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(runNamedStatement(runner, market, 'blog.lock-tags', {})).rejects.toBeInstanceOf(
      NamedStatementRefusedError,
    );
  });
});

describe.each(['AU', 'ZZ'] as const)('catalog.lock-category-slug in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive slug lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'catalog.lock-category-slug', {
      slug: 'fresh-meat',
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1704::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, 'fresh-meat']);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed slug and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    for (const slug of ["x' OR '1", 'Upper', '-a', 'a--b', '', 'a', 'a'.repeat(81)]) {
      await expect(
        runNamedStatement(runner, market, 'catalog.lock-category-slug', { slug }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
    await expect(
      runNamedStatement(runner, market, 'catalog.lock-category-slug', { slug: 'fresh-meat' }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('catalog.lock-seller-shelves in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it("takes the exclusive lock of one seller's shelves keyed on the unit Market and tenant", async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'catalog.lock-seller-shelves', {
      sellerId: ID(7),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1707::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(7)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed seller id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    for (const sellerId of ["x' OR '1", '', 'not-a-uuid']) {
      await expect(
        runNamedStatement(runner, market, 'catalog.lock-seller-shelves', { sellerId }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
    await expect(
      runNamedStatement(runner, market, 'catalog.lock-seller-shelves', { sellerId: ID(7) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('catalog.lock-seller-products in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it("takes the exclusive lock of one seller's product count keyed on the unit Market and tenant", async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'catalog.lock-seller-products', {
      sellerId: ID(7),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1714::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(7)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed seller id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    for (const sellerId of ["x' OR '1", '', 'not-a-uuid']) {
      await expect(
        runNamedStatement(runner, market, 'catalog.lock-seller-products', { sellerId }),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
    await expect(
      runNamedStatement(runner, market, 'catalog.lock-seller-products', { sellerId: ID(7) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('customers.lock-address-book in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive account lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'customers.lock-address-book', {
      accountId: ID(5),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1705::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed account id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'customers.lock-address-book', { accountId: "x' OR '1" }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'customers.lock-address-book', { accountId: ID(5) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('assistant.lock-account in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive account lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'assistant.lock-account', {
      accountId: ID(5),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1718::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed account id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'assistant.lock-account', { accountId: "x' OR '1" }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'assistant.lock-account', { accountId: ID(5) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('ordering.lock-account-payments in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive account lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'ordering.lock-account-payments', {
      accountId: ID(5),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1719::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(5)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed account id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'ordering.lock-account-payments', {
        accountId: "x' OR '1",
      }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'ordering.lock-account-payments', { accountId: ID(5) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('identity.lock-invitation in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('takes the exclusive invitation lock keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ locked: true }]);
    const rows = await runNamedStatement(runner, market, 'identity.lock-invitation', {
      invitationId: ID(6),
    });
    expect(rows).toEqual([{ locked: true }]);
    expect(seen[0]!.sql).toContain('pg_advisory_xact_lock(');
    expect(seen[0]!.sql).toContain('1706::int4');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(6)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed invitation id and a missing row', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'identity.lock-invitation', { invitationId: "x' OR '1" }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'identity.lock-invitation', { invitationId: ID(6) }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
  });
});

describe.each(['AU', 'ZZ'] as const)('agents.lock-join-code in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');

  it('locks the join code row of one invitation in the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ code_id: ID(7) }]);
    const rows = await runNamedStatement(runner, market, 'agents.lock-join-code', {
      invitationId: ID(6),
    });
    expect(rows).toEqual([{ codeId: ID(7) }]);
    expect(seen[0]!.sql).toContain('FOR UPDATE OF j');
    expect(seen[0]!.sql).toContain('"agents"."join_codes"');
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(6)]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    const forged = { sql: seen[0]!.sql, values: [market.marketId, market.tenantId, "x' OR '1"] };
    expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
  });

  it('refuses a malformed invitation id and answers no row for an unknown one', async () => {
    const { runner } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, 'agents.lock-join-code', { invitationId: "x' OR '1" }),
    ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(
      runNamedStatement(runner, market, 'agents.lock-join-code', { invitationId: ID(6) }),
    ).resolves.toEqual([]);
  });
});

describe.each(['AU', 'ZZ'] as const)('ordering.buyer-first-with-sellers in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const at = new Date('2026-11-20T10:00:00Z');

  it('reads the earliest paid seller order per seller, bound to the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([
      { seller_id: ID(1), seller_order_id: ID(11), order_id: ID(21), confirmed_at: at },
    ]);
    const rows = await runNamedStatement(runner, market, 'ordering.buyer-first-with-sellers', {
      accountId: ID(7),
      sellerIds: [ID(1), ID(2), ID(1)],
    });
    expect(rows).toEqual([
      { sellerId: ID(1), sellerOrderId: ID(11), orderId: ID(21), confirmedAt: at },
    ]);
    expect(seen[0]!.sql).toContain('DISTINCT ON (s.seller_id)');
    expect(seen[0]!.sql).toContain("o.status = 'confirmed'");
    expect(seen[0]!.sql).toContain('ORDER BY s.seller_id, o.confirmed_at, o.id');
    // Duplicates go once; the Market and tenant come from the unit.
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, ID(7), [ID(1), ID(2)]]);
    const request = { operation: '$queryRaw', args: seen[0] };
    expect(isApprovedStatement(request, market)).toBe(true);
    expect(isApprovedStatement(request, other)).toBe(false);
    expect(isApprovedStatement({ operation: '$executeRaw', args: seen[0] }, market)).toBe(false);
    for (const values of [
      [market.marketId, market.tenantId, "x' OR '1", [ID(1)]],
      [market.marketId, market.tenantId, ID(7), ["x' OR '1"]],
      [market.marketId, market.tenantId, ID(7), []],
      [market.marketId, market.tenantId, ID(7), ID(1)],
      [market.marketId, market.tenantId, ID(7), [ID(1)], 'extra'],
    ]) {
      const forged = { sql: seen[0]!.sql, values };
      expect(isApprovedStatement({ operation: '$queryRaw', args: forged }, market)).toBe(false);
    }
  });

  it('refuses a malformed account or seller id, no seller, and too many sellers', async () => {
    const { runner, seen } = runnerAnswering([]);
    const run = (accountId: string, sellerIds: readonly string[]) =>
      runNamedStatement(runner, market, 'ordering.buyer-first-with-sellers', {
        accountId,
        sellerIds,
      });
    for (const call of [
      run("x' OR '1", [ID(1)]),
      run(ID(7), ["x' OR '1"]),
      run(ID(7), []),
      run(
        ID(7),
        Array.from({ length: 101 }, (_, n) => ID(n + 1)),
      ),
    ]) {
      await expect(call).rejects.toBeInstanceOf(NamedStatementRefusedError);
    }
    expect(seen).toHaveLength(0);
  });
});

describe.each(['AU', 'ZZ'] as const)('reporting.lock-order-net-revenue in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const NAME = 'reporting.lock-order-net-revenue';

  it('locks the rows in order id order, keyed on the unit Market and tenant', async () => {
    const { runner, seen } = runnerAnswering([{ order_id: ID(1) }, { order_id: ID(2) }]);
    const rows = await runNamedStatement(runner, market, NAME, {
      orderIds: [ID(2), ID(1), ID(2)],
    });
    expect(rows).toEqual([{ orderId: ID(1) }, { orderId: ID(2) }]);
    expect(seen[0]!.sql).toMatch(/ORDER BY o\.order_id\s+FOR UPDATE OF o$/u);
    expect(seen[0]!.values).toEqual([market.marketId, market.tenantId, [ID(2), ID(1)]]);
    const approved = (args: unknown, target = market, operation = '$queryRaw') =>
      isApprovedStatement({ operation, args }, target);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    expect(approved(seen[0], market, '$executeRaw')).toBe(false);
    const { sql } = seen[0]!;
    const { marketId, tenantId } = market;
    const ids = Array.from({ length: MAX_LOCKED_NET_REVENUE_ORDERS + 1 }, (_, n) => ID(n));
    for (const values of [
      [marketId, tenantId, ["x' OR '1"]],
      [marketId, tenantId, []],
      [marketId, tenantId, ids],
      [marketId, tenantId, [ID(1)], 1],
      [marketId, 'other', [ID(1)]],
    ]) {
      expect(approved({ sql, values })).toBe(false);
    }
    expect(approved({ sql: `${sql} NOWAIT`, values: [marketId, tenantId, [ID(1)]] })).toBe(false);
  });

  it.each([
    ['ids-empty', []],
    [
      'ids-too-many',
      Array.from({ length: MAX_LOCKED_NET_REVENUE_ORDERS + 1 }, (_, n) => ID(n + 1)),
    ],
    ['ids-malformed', ['not-a-uuid']],
    ['ids-malformed', 'x' as never],
  ])('refuses %s before any query', async (reason, orderIds) => {
    const { runner, seen } = runnerAnswering([]);
    await expect(runNamedStatement(runner, market, NAME, { orderIds })).rejects.toEqual(
      new NamedStatementRefusedError(NAME, reason as never),
    );
    expect(seen).toHaveLength(0);
  });

  it('fails when a row is missing', async () => {
    const { runner } = runnerAnswering([{ order_id: ID(1) }]);
    await expect(
      runNamedStatement(runner, market, NAME, { orderIds: [ID(1), ID(2)] }),
    ).rejects.toEqual(new NamedStatementRefusedError(NAME, 'rows-missing'));
  });
});

describe.each(['AU', 'ZZ'] as const)('the wallet reconcile statements in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const approved = (args: unknown, target = market, operation = '$queryRaw') =>
    isApprovedStatement({ operation, args }, target);

  it('wallet.balance-mismatches binds the unit Market and tenant to every table', async () => {
    const { runner, seen } = runnerAnswering([
      { name: 'lots-vs-available', account_id: ID(1), expected: '107', actual: '100' },
    ]);
    expect(
      await runNamedStatement(runner, market, 'wallet.balance-mismatches', { limit: 101 }),
    ).toEqual([{ check: 'lots-vs-available', accountId: ID(1), expected: 107n, actual: 100n }]);
    const { sql, values } = seen[0]!;
    const scope = [market.marketId, market.tenantId];
    expect(values).toEqual([...scope, ...scope, ...scope, ...scope, ...scope, 101]);
    expect(sql.match(/FROM "wallet"/gu)).toHaveLength(5);
    expect(sql).not.toMatch(/\bFOR (UPDATE|SHARE|NO KEY)/u);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    expect(approved(seen[0], market, '$executeRaw')).toBe(false);
    for (let n = 0; n < 10; n += 1) {
      const forged = [...values];
      forged[n] = n % 2 === 0 ? other.marketId : 'other';
      expect(approved({ sql, values: forged })).toBe(false);
    }
    for (const limit of [0, 102, 1.5, '5']) {
      expect(approved({ sql, values: [...values.slice(0, 10), limit] })).toBe(false);
    }
    expect(approved({ sql, values: [...values, 1] })).toBe(false);
  });

  it('wallet.unbalanced-journals reads one bounded page after an id', async () => {
    const { runner, seen } = runnerAnswering([
      { last_id: ID(9), read: 2, journal_id: null, total: null },
    ]);
    const run = (after: string, page: number, limit: number) =>
      runNamedStatement(runner, market, 'wallet.unbalanced-journals', { after, page, limit });
    expect(await run(ID(1), 10_000, 5)).toEqual([
      { lastId: ID(9), read: 2, journalId: null, total: 0n },
    ]);
    const { sql, values } = seen[0]!;
    const { marketId, tenantId } = market;
    expect(values).toEqual([marketId, tenantId, ID(1), 10_000, marketId, tenantId, 5]);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    for (const forged of [
      [marketId, tenantId, "x' OR '1", 10, marketId, tenantId, 5],
      [marketId, tenantId, ID(1), 10_001, marketId, tenantId, 5],
      [marketId, tenantId, ID(1), 10, other.marketId, tenantId, 5],
      [marketId, tenantId, ID(1), 10, marketId, 'other', 5],
      [marketId, tenantId, ID(1), 10, marketId, tenantId, 102],
      [marketId, tenantId, ID(1), 10, marketId, tenantId],
    ]) {
      expect(approved({ sql, values: forged })).toBe(false);
    }
    await expect(run("x' OR '1", 10, 5)).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(run(ID(1), 10_001, 5)).rejects.toBeInstanceOf(RangeError);
    await expect(run(ID(1), 10, 0)).rejects.toBeInstanceOf(RangeError);
    await expect(
      runNamedStatement(runner, market, 'wallet.balance-mismatches', { limit: 102 }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(seen).toHaveLength(1);
  });
});

// The nightly checks of our own books (accounting 1.4).
describe.each(['AU', 'ZZ'] as const)('the book check statements in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const approved = (args: unknown, target = market, operation = '$queryRaw') =>
    isApprovedStatement({ operation, args }, target);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const page = { last_id: ID(9), read: 2 };

  it.each([
    {
      name: 'commission-payouts.payout-book-faults' as const,
      tables: 4,
      rows: [
        {
          ...page,
          kind: 'order-paid',
          subject_id: ID(1),
          seller_id: ID(2),
          currency,
          expected: '107',
          actual: '-100',
        },
        { ...page, kind: null },
      ],
      faults: [
        {
          kind: 'order-paid',
          subjectId: ID(1),
          sellerId: ID(2),
          currency,
          expected: 107n,
          actual: -100n,
        },
        null,
      ],
    },
    {
      name: 'commission-payouts.reward-book-faults' as const,
      tables: 2,
      rows: [
        {
          ...page,
          reward_id: ID(1),
          seller_id: ID(2),
          currency,
          taken: '107',
          entries: '100',
        },
        { ...page, reward_id: null },
      ],
      faults: [{ rewardId: ID(1), sellerId: ID(2), currency, taken: 107n, entries: 100n }, null],
    },
  ])('$name reads one bounded page, in its own Market only', async (statement) => {
    const { name, tables } = statement;
    const { runner, seen } = runnerAnswering(statement.rows);
    const run = (after: string, size: number, limit: number) =>
      runNamedStatement(runner, market, name, { after, page: size, limit });
    expect(await run(ID(1), 5000, 501)).toEqual(
      statement.faults.map((fault) => ({ lastId: ID(9), read: 2, fault })),
    );
    const { sql, values } = seen[0]!;
    const scope = [market.marketId, market.tenantId];
    expect(values).toEqual([
      ...scope,
      ID(1),
      5000,
      ...Array.from({ length: tables - 1 }, () => scope).flat(),
      501,
    ]);
    expect(sql.match(/(FROM|JOIN) "commission_payouts"/gu)).toHaveLength(tables);
    expect(sql).not.toMatch(/\bFOR (UPDATE|SHARE|NO KEY)/u);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    expect(approved(seen[0], market, '$executeRaw')).toBe(false);
    const forge = (position: number, by: unknown) => {
      const forged: unknown[] = [...values];
      forged[position] = by;
      return approved({ sql, values: forged });
    };
    for (const [position, value] of values.entries()) {
      if (value === market.marketId) expect(forge(position, other.marketId)).toBe(false);
      else if (value === market.tenantId) expect(forge(position, 'other')).toBe(false);
    }
    expect(forge(2, "x' OR '1")).toBe(false);
    for (const size of [0, 5001, 1.5, '5']) expect(forge(3, size)).toBe(false);
    for (const limit of [0, 502, 1.5, '5']) expect(forge(values.length - 1, limit)).toBe(false);
    expect(approved({ sql, values: [...values, 1] })).toBe(false);
    await expect(run("x' OR '1", 10, 5)).rejects.toBeInstanceOf(NamedStatementRefusedError);
    await expect(run(ID(1), 5001, 5)).rejects.toBeInstanceOf(RangeError);
    await expect(run(ID(1), 10, 502)).rejects.toBeInstanceOf(RangeError);
    expect(seen).toHaveLength(1);
  });
});

describe.each(['AU', 'ZZ'] as const)('reporting.own-tax-supplies in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const NAME = 'reporting.own-tax-supplies';
  const params = { currency: 'AUD', from: '2032-05-01', to: '2032-05-31' };
  const approved = (args: unknown, target = market, operation = '$queryRaw') =>
    isApprovedStatement({ operation, args }, target);

  it('binds the unit Market and tenant to every table, and only reads', async () => {
    const { runner, seen } = runnerAnswering([
      {
        supply: 'delivery',
        platform_status: 'unknown',
        tax_recorded: true,
        items: 2,
        net: '2000',
        tax: '200',
      },
    ]);
    expect(await runNamedStatement(runner, market, NAME, params)).toEqual([
      {
        supply: 'delivery',
        platformStatus: 'unknown',
        taxRecorded: true,
        items: 2,
        net: 2000n,
        tax: 200n,
      },
    ]);
    const { sql, values } = seen[0]!;
    const tables = sql.match(/(FROM|JOIN) "reporting"/gu)!.length;
    expect(tables).toBe(5);
    expect(values.filter((value) => value === market.marketId)).toHaveLength(tables);
    expect(values.filter((value) => value === market.tenantId)).toHaveLength(tables);
    expect(sql).not.toMatch(/\bFOR (UPDATE|SHARE|NO KEY)/u);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    expect(approved(seen[0], market, '$executeRaw')).toBe(false);
    for (let n = 0; n < values.length; n += 1) {
      const forged = [...values];
      forged[n] = 'other';
      expect(approved({ sql, values: forged })).toBe(false);
    }
    expect(approved({ sql, values: [...values, 1] })).toBe(false);
    expect(approved({ sql, values: values.slice(0, -1) })).toBe(false);
  });

  it.each([
    { currency: 'aud' },
    { currency: "A'D" },
    { from: '2032-5-1' },
    { to: "2032-05-31' OR '1" },
    { from: '2032-06-01' },
  ])('refuses %j before any query', async (over) => {
    const { runner, seen } = runnerAnswering([]);
    await expect(
      runNamedStatement(runner, market, NAME, { ...params, ...over }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(seen).toHaveLength(0);
  });
});

describe.each(['AU', 'ZZ'] as const)('commission-payouts.owed-to-sellers in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const NAME = 'commission-payouts.owed-to-sellers';
  const params = { currency: 'AUD', now: '2032-05-01T00:00:00.123Z' };
  const approved = (args: unknown, target = market, operation = '$queryRaw') =>
    isApprovedStatement({ operation, args }, target);
  const sums = {
    held_orders: '1',
    due_now: '2',
    due_by_slot: '3',
    later: '4',
    balance: '-5',
    underpaid: '6',
    underpaid_held: '2',
    live_netted: '7',
    given_back: '3',
    unsent: '8',
    to_send: '9',
  };

  it('is not misled by a Market id that looks like a currency', () => {
    const nzl = { ...market, marketId: 'NZL' as typeof market.marketId };
    const own = owedToSellersStatement(nzl, params.currency, params.now);
    expect(approved(own, nzl)).toBe(true);
    expect(approved(own)).toBe(false);
  });

  it('binds the unit Market and tenant to every table, and only reads', async () => {
    const { runner, seen } = runnerAnswering([
      { seller_id: 's', block_reason: null, next_slot_at: new Date(0), seller_held: true, ...sums },
    ]);
    expect(await runNamedStatement(runner, market, NAME, params)).toEqual([
      {
        sellerId: 's',
        blockReason: null,
        nextSlotAt: new Date(0),
        sellerHeld: true,
        heldOrders: 1n,
        dueNow: 2n,
        dueBySlot: 3n,
        later: 4n,
        balance: -5n,
        underpaid: 6n,
        underpaidHeld: 2n,
        liveNetted: 7n,
        givenBack: 3n,
        unsent: 8n,
        toSend: 9n,
      },
    ]);
    const { sql, values } = seen[0]!;
    const tables = sql.match(/(FROM|JOIN) "commission_payouts"/gu)!.length;
    expect(tables).toBe(8);
    expect(values.filter((value) => value === market.marketId)).toHaveLength(tables);
    expect(values.filter((value) => value === market.tenantId)).toHaveLength(tables);
    expect(sql).not.toMatch(/\bFOR (UPDATE|SHARE|NO KEY)/u);
    expect(approved(seen[0])).toBe(true);
    expect(approved(seen[0], other)).toBe(false);
    expect(approved(seen[0], market, '$executeRaw')).toBe(false);
    for (let n = 0; n < values.length; n += 1) {
      const forged = [...values];
      forged[n] = 'other';
      expect(approved({ sql, values: forged })).toBe(false);
    }
    expect(approved({ sql, values: [...values, 1] })).toBe(false);
    expect(approved({ sql, values: values.slice(0, -1) })).toBe(false);
  });

  it.each([{ currency: 'aud' }, { now: '2032-05-01' }, { now: "2032-05-01T00:00:00Z' OR '1" }])(
    'refuses %j before any query',
    async (over) => {
      const { runner, seen } = runnerAnswering([]);
      await expect(
        runNamedStatement(runner, market, NAME, { ...params, ...over }),
      ).rejects.toBeInstanceOf(RangeError);
      expect(seen).toHaveLength(0);
    },
  );
});
