import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { BookPage } from '../../src/modules/commission-payouts/application/ports/money-books';
import type {
  ListedDifference,
  MoneyDifferenceFilter,
} from '../../src/modules/commission-payouts/domain/admin-money-check-list';
import {
  isCredit,
  LEDGER_KINDS,
  type LedgerEntry,
  type LedgerKind,
} from '../../src/modules/commission-payouts/domain/ledger';
import type { FoundDifference } from '../../src/modules/commission-payouts/domain/money-check';
import {
  moveTo,
  openPayout,
  type Payout,
} from '../../src/modules/commission-payouts/domain/payout';
import { PrismaAdminMoneyCheckReader } from '../../src/modules/commission-payouts/infrastructure/prisma-admin-money-check.reader';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaMoneyBooksReader } from '../../src/modules/commission-payouts/infrastructure/prisma-money-books.reader';
import { PrismaMoneyCheckRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-money-check.repository';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The checks of our own books and the admin page Money checks on PostgreSQL (accounting 1.4), for
// both Market fixtures: what the seller ledger check finds and what it leaves alone, the list's reads
// and closing. The commission rewards have theirs in commission-payouts-rewards.db-spec.ts, the
// wallet in wallet-ledger.db-spec.ts. The days are years away from those of the other specs.

describe.each(TEST_MARKETS)('money books in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const DAY = Temporal.PlainDate.from(code === 'AU' ? '2033-04-09' : '2033-05-09');
  const T0 = Temporal.Instant.from(`${DAY.add({ days: 1 }).toString()}T04:00:00Z`);
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let ledger: PrismaLedgerRepository;
  let payouts: PrismaPayoutRepository;
  let books: PrismaMoneyBooksReader;
  let checks: PrismaMoneyCheckRepository;
  let list: PrismaAdminMoneyCheckReader;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    ledger = new PrismaLedgerRepository(db.service);
    payouts = new PrismaPayoutRepository(db.service);
    books = new PrismaMoneyBooksReader(db.service);
    checks = new PrismaMoneyCheckRepository(db.service);
    list = new PrismaAdminMoneyCheckReader(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  describe('the seller ledger', () => {
    const entry = (
      sellerId: Id<'Seller'>,
      sellerOrderId: Id<'SellerOrder'>,
      kind: LedgerKind,
      amount: bigint,
      recordedAt = T0,
    ): LedgerEntry => {
      const points = kind.includes('seller-points');
      const rated = kind.includes('commission') || kind.endsWith('seller-points-tax');
      const reversal = kind.startsWith('refund') || kind.startsWith('dispute');
      const ofOrder =
        points ||
        kind.includes('shipping') ||
        kind.startsWith('dispute') ||
        kind.includes('cashback');
      return {
        id: ids.next<'LedgerEntry'>(),
        sellerId,
        orderId: ids.next<'Order'>(),
        sellerOrderId,
        orderLineId: ofOrder ? null : ids.next<'OrderLine'>(),
        kind,
        amount: { amount, currency },
        rateBps: rated ? 1000 : null,
        baseAmount: rated ? 100_000n : null,
        sourceId: reversal || points || kind === 'cashback-seller' ? ids.next<'Refund'>() : null,
        occurredAt: T0,
        recordedAt,
      };
    };
    const write = (...entries: readonly LedgerEntry[]) =>
      value(market, () => ledger.append(market, entries));
    const openOf = (
      sellerId: Id<'Seller'>,
      items: readonly { sellerOrderId: Id<'SellerOrder'>; amount: bigint }[],
      netted = 0n,
    ) =>
      openPayout({
        id: ids.next<'Payout'>(),
        sellerId,
        currency,
        items,
        netted,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: 1n,
        slotAt: T0,
        now: T0,
      });
    /** A payout with its orders, moved on to `state` one step at a time, as the application does. */
    const payoutIn = async (
      state: 'instructing' | 'instructed' | 'paid' | 'not-sent',
      sellerId: Id<'Seller'>,
      items: readonly { sellerOrderId: Id<'SellerOrder'>; amount: bigint }[],
      netted = 0n,
    ): Promise<Payout> => {
      const opened = openOf(sellerId, items, netted);
      await value(market, () => payouts.insert(market, opened, items));
      let current = opened;
      const step = async (next: Payout) => {
        expect(await value(market, () => payouts.change(market, current, next))).toBe(true);
        current = next;
      };
      if (current.state !== 'instructing') {
        await step(moveTo(current, 'instructing', T0, { instructingAt: T0 }));
      }
      if (state === 'instructed' || state === 'paid') {
        await step(moveTo(current, 'instructed', T0, { transferExecutionId: randomUUID() }));
      }
      if (state === 'paid') await step(moveTo(current, 'paid', T0));
      if (state === 'not-sent') {
        await step(moveTo(current, 'not-sent', T0, { outcomeCode: 'not-sent.abandoned' }));
      }
      return current;
    };
    /** Every fault of the Market about these subjects, read in pages of `size`. */
    const faultsOf = async (subjects: readonly string[], size = 1000, target = market) => {
      const found: FoundDifference[] = [];
      let after: string | null = null;
      for (;;) {
        const from: string | null = after;
        const page: BookPage = await value(target, () => books.payouts(target, from, size, 501));
        found.push(...page.differences.filter(({ subjectRef }) => subjects.includes(subjectRef)));
        if (page.read < size) return found;
        after = page.last;
      }
    };
    const order = async (sellerId: Id<'Seller'>, amount: bigint) => {
      const sellerOrderId = ids.next<'SellerOrder'>();
      await write(entry(sellerId, sellerOrderId, 'sale', amount));
      return { sellerOrderId, amount };
    };

    it('agrees with every state a payout can be in', async () => {
      const all: string[] = [];
      for (const state of ['instructing', 'instructed', 'paid', 'not-sent'] as const) {
        const sellerId = ids.next<'Seller'>();
        const items = [await order(sellerId, 5000n), await order(sellerId, 7000n)];
        const payout = await payoutIn(state, sellerId, items);
        all.push(payout.id, ...items.map(({ sellerOrderId }) => sellerOrderId));
      }
      expect(await faultsOf(all)).toEqual([]);
    });

    it('knows the sign of every kind of the ledger', async () => {
      const sellerId = ids.next<'Seller'>();
      const items = [];
      for (const kind of LEDGER_KINDS) {
        const sellerOrderId = ids.next<'SellerOrder'>();
        await write(entry(sellerId, sellerOrderId, 'sale', 10_000n));
        // As a row: the application does not write every kind yet (ADR-0073).
        const row = entry(sellerId, sellerOrderId, kind, 7n);
        await sql.query(
          `INSERT INTO commission_payouts.ledger_entries
             (market_id, id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind,
              amount, currency, rate_bps, base_amount, source_id, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)`,
          [
            market.marketId,
            row.id,
            market.tenantId,
            sellerId,
            row.orderId,
            sellerOrderId,
            row.orderLineId,
            kind,
            7,
            currency,
            row.rateBps,
            row.baseAmount,
            row.sourceId,
            T0.toString(),
          ],
        );
        items.push({ sellerOrderId, amount: isCredit(kind) ? 10_007n : 9_993n });
      }
      await payoutIn('instructed', sellerId, items);
      expect(await faultsOf(items.map(({ sellerOrderId }) => sellerOrderId))).toEqual([]);
    });

    it('leaves alone what the ledger said when it was paid, whatever came later', async () => {
      const sellerId = ids.next<'Seller'>();
      const item = await order(sellerId, 9000n);
      await payoutIn('paid', sellerId, [item]);
      const later = T0.add({ hours: 48 });
      await write(entry(sellerId, item.sellerOrderId, 'refund-sale', 4000n, later));
      expect(await faultsOf([item.sellerOrderId])).toEqual([]);
    });

    it('finds an order paid with an amount its ledger did not say, also of another seller', async () => {
      const sellerId = ids.next<'Seller'>();
      const wrong = { ...(await order(sellerId, 9000n)), amount: 9001n };
      const unknown = { sellerOrderId: ids.next<'SellerOrder'>(), amount: 500n };
      const foreign = await order(ids.next<'Seller'>(), 700n);
      const items = [wrong, unknown, foreign];
      const payout = await payoutIn('paid', sellerId, items);
      const subjects = [payout.id, ...items.map(({ sellerOrderId }) => sellerOrderId)];
      const said = new Map([
        [wrong.sellerOrderId, 9000n],
        [unknown.sellerOrderId, 0n],
        [foreign.sellerOrderId, 0n],
      ]);
      const found = await faultsOf(subjects);
      expect(found).toHaveLength(3);
      for (const { sellerOrderId, amount } of items) {
        expect(found).toContainEqual({
          check: 'seller-ledger',
          kind: 'order-paid',
          subjectType: 'seller-order',
          subjectRef: sellerOrderId,
          providerRef: null,
          sellerIds: [sellerId],
          orderId: null,
          ours: { amountMinor: said.get(sellerOrderId), currency, state: null },
          stripe: { amountMinor: amount, currency, state: null },
        });
      }
      // The same answer in small pages; the other Market never sees them.
      expect(await faultsOf(subjects, 2)).toHaveLength(3);
      expect(await faultsOf(subjects, 1000, other)).toEqual([]);
    });

    it('finds an old amount: the ledger had gone down before the payout was made', async () => {
      const sellerId = ids.next<'Seller'>();
      const paidLate = async (reducedAt: Temporal.Instant) => {
        const sellerOrderId = ids.next<'SellerOrder'>();
        await write(
          entry(sellerId, sellerOrderId, 'sale', 9000n, T0.subtract({ hours: 48 })),
          entry(sellerId, sellerOrderId, 'refund-sale', 4000n, reducedAt),
        );
        return { sellerOrderId, amount: 9000n };
      };
      const old = await paidLate(T0.subtract({ minutes: 3 }));
      const atOnce = await paidLate(T0.subtract({ minutes: 1 }));
      // Worth 9000 only since a row that came long after the payout was made.
      const early = { ...(await order(sellerId, 8000n)), amount: 9000n };
      await write(
        entry(sellerId, early.sellerOrderId, 'sale', 1000n, T0.add({ minutes: 16 })),
      );
      const duringRun = { ...(await order(sellerId, 8000n)), amount: 9000n };
      await write(
        entry(sellerId, duringRun.sellerOrderId, 'sale', 1000n, T0.add({ minutes: 9 })),
      );
      const items = [old, atOnce, early, duringRun];
      await payoutIn('paid', sellerId, items);
      const found = await faultsOf(items.map(({ sellerOrderId }) => sellerOrderId));
      expect(
        found.map(({ subjectRef, ours, stripe }) => [
          subjectRef,
          ours!.amountMinor,
          stripe!.amountMinor,
        ]),
      ).toEqual(
        [
          [old.sellerOrderId, 5000n, 9000n],
          [early.sellerOrderId, 8000n, 9000n],
        ].sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
      );
    });

    it('finds a journal that does not say what the payout says', async () => {
      const sellerId = ids.next<'Seller'>();
      const payout = await payoutIn('instructing', sellerId, [await order(sellerId, 6000n)]);
      // The guard never lets such a row in: written here as somebody with the owner's rights could.
      await owner.query('BEGIN');
      try {
        await owner.query(
          'ALTER TABLE commission_payouts.payout_postings DISABLE TRIGGER payout_postings_guard_insert',
        );
        const forge = (kind: string, money: string, transfer: string | null) =>
          owner.query(
            `INSERT INTO commission_payouts.payout_postings
               (market_id, payout_id, kind, seq, tenant_id, seller_id, currency, payable_minor,
                in_transit_minor, receivable_minor, cash_minor, transfer_execution_id, posted_at)
             SELECT market_id, id, $2, 1, tenant_id, seller_id, currency, ${money}, $3, now()
               FROM commission_payouts.payouts WHERE id = $1`,
            [payout.id, kind, transfer],
          );
        await forge('payout-unwound', '-10, 10, 0, 0', null);
        await forge('transfer-settled', '0, 25, 0, -25', randomUUID());
        await owner.query(
          'ALTER TABLE commission_payouts.payout_postings ENABLE TRIGGER payout_postings_guard_insert',
        );
        await owner.query('COMMIT');
      } catch (error) {
        await owner.query('ROLLBACK');
        throw error;
      }
      const found = (await faultsOf([payout.id])).map(({ kind, ours, stripe }) => [
        kind,
        ours!.amountMinor,
        stripe!.amountMinor,
      ]);
      expect(found).toEqual([
        ['journal-cash', 0n, 25n],
        ['journal-payable', 6000n, 5990n],
        ['journal-transit', 6000n, 5965n],
      ]);
    });
  });

  describe('the page Money checks', () => {
    const from = T0;
    const to = T0.add({ hours: 24 });
    const none: MoneyDifferenceFilter = {
      status: null,
      check: null,
      reference: null,
      from,
      to,
      sellerIds: null,
    };
    const newest = { key: 'found', direction: 'desc' } as const;
    const sellerId = ids.next<'Seller'>();
    const orderId = randomUUID();
    const stored: { readonly id: Id<'MoneyDifference'>; readonly subjectRef: string }[] = [];
    const store = async (over: Partial<FoundDifference>, minutes: number) => {
      const id = ids.next<'MoneyDifference'>();
      const found: FoundDifference = {
        check: 'refunds',
        kind: 'amount',
        subjectType: 'refund',
        subjectRef: randomUUID(),
        providerRef: `re_${id.replaceAll('-', '')}`,
        sellerIds: [],
        orderId: null,
        ours: { amountMinor: 100n, currency, state: null },
        stripe: { amountMinor: 90n, currency, state: null },
        ...over,
      };
      await value(market, () =>
        checks.insertDifferences(market, [{ ...found, id }], DAY, T0.add({ minutes })),
      );
      stored.push({ id, subjectRef: found.subjectRef });
    };
    const idsOf = (rows: readonly { readonly id: string }[]) => rows.map(({ id }) => id);
    const page = (over: Partial<MoneyDifferenceFilter> = {}, limit = 10, target = market) =>
      value(target, () => list.page(target, { ...none, ...over }, newest, 0, limit));

    beforeAll(async () => {
      await store({}, 1);
      await store({ sellerIds: [sellerId], orderId }, 2);
      await store(
        {
          check: 'store-credit',
          kind: 'credit-lots',
          subjectType: 'wallet-account',
          providerRef: null,
        },
        3,
      );
      // Two found at the same moment: the id decides.
      await store({}, 4);
      await store({}, 4);
      stored.push(...stored.splice(3).sort((a, b) => (a.id < b.id ? -1 : 1)));
    });

    it('lists, filters and counts, newest first, in its own Market only', async () => {
      const [a, b, c, d, e] = idsOf(stored) as [string, string, string, string, string];
      expect(idsOf(await page())).toEqual([e, d, c, b, a]);
      expect(await page({}, 10, other)).toEqual([]);
      expect(idsOf(await page({ check: 'store-credit' }))).toEqual([c]);
      expect(idsOf(await page({ sellerIds: [sellerId] }))).toEqual([b]);
      expect(await page({ sellerIds: [] })).toEqual([]);
      expect(
        idsOf(await page({ from: T0.add({ minutes: 3 }), to: T0.add({ minutes: 4 }) })),
      ).toEqual([c]);
      for (const [reference, id] of [
        [a, a],
        [a.toUpperCase(), a],
        [stored[0]!.subjectRef, a],
        [`re_${a.replaceAll('-', '')}`, a],
      ] as const) {
        expect([reference, idsOf(await page({ reference }))]).toEqual([reference, [id]]);
      }
      expect(await page({ reference: `RE_${a.replaceAll('-', '')}` })).toEqual([]);
      expect(await value(market, () => list.count(market, none))).toBe(5);
      const oldest = { key: 'last-found', direction: 'asc' } as const;
      expect(await value(market, () => list.idsPage(market, none, oldest, 2))).toEqual([a, b]);

      // Previous/Next: no row twice, none left out, also between two of one moment.
      const seen: string[] = [];
      const next = async (after: ListedDifference | null): Promise<void> => {
        const [row] = await value(market, () => list.page(market, none, newest, 0, 1, after));
        if (row === undefined) return;
        seen.push(row.id);
        await next(row);
      };
      await next(null);
      expect(seen).toEqual([e, d, c, b, a]);
    });

    it('closes an open one once, and counts it as closed', async () => {
      const id = stored[0]!.id;
      const by = ids.next<'Account'>();
      const at = T0.add({ hours: 2 });
      const close = (one: Id<'MoneyDifference'>, target = market) =>
        value(target, () => list.close(target, one, { at, by, reason: 'expected' }));
      const before = await value(market, () => list.countByStatus(market));
      expect(await close(id, other)).toBe(false);
      expect(await close(id)).toBe(true);
      expect(await close(id)).toBe(false);
      const [row] = await value(market, () => list.byIds(market, [id]));
      expect(row).toMatchObject({ closedBy: by, closeReason: 'expected' });
      expect(row!.closedAt!.toString()).toBe(at.toString());
      expect(await value(market, () => list.countByStatus(market))).toEqual({
        ...before,
        open: before.open - 1,
        closed: before.closed + 1,
      });

      // Of two admins at the same moment one closes it, and the other is told that it is not open.
      const raced = stored[2]!.id;
      expect((await Promise.all([close(raced), close(raced)])).sort()).toEqual([false, true]);

      // One that has gone by itself cannot be closed any more.
      const gone = stored[1]!.id;
      const [live] = await value(market, () =>
        checks.differencesOf(market, 'refunds', [stored[1]!.subjectRef]),
      );
      await value(market, () => checks.markGone(market, [live!], at));
      expect(await close(gone)).toBe(false);
      expect(idsOf(await page({ status: 'closed' }))).toEqual([raced, id]);
      expect(idsOf(await page({ status: 'cleared' }))).toEqual([gone]);
      expect(idsOf(await page({ status: 'open' }))).toEqual(idsOf(stored).slice(3).reverse());
      // The CHECK says what a reason may be; the row that was closed stays as it is.
      await expect(
        sql.query(
          `UPDATE commission_payouts.money_check_differences SET close_reason = 'test-data'
            WHERE id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({ code: '23001' });
    });

    it('puts the runs of a day together', async () => {
      const run = (minutes: number, failed: boolean) =>
        value(market, () =>
          checks.insertRun(market, {
            id: ids.next<'MoneyCheckRun'>(),
            check: 'store-credit',
            day: DAY,
            from: T0.subtract({ hours: 24 }),
            to: T0,
            outcome: failed
              ? { state: 'not-run', reason: 'too-many' }
              : { state: 'done', compared: 1, found: 0, truncated: false },
            startedAt: T0.add({ minutes }),
            finishedAt: T0.add({ minutes: minutes + 1 }),
          }),
        );
      await run(0, true);
      await run(60, true);
      await run(120, false);
      const runs = await value(market, () => list.runs(market));
      const own = runs
        .filter(({ check, day }) => check === 'store-credit' && day.equals(DAY))
        .map(({ notRun, finishedAt }) => [notRun, finishedAt.toString()]);
      expect(own).toHaveLength(2);
      expect(own).toEqual(
        expect.arrayContaining([
          ['too-many', T0.add({ minutes: 61 }).toString()],
          [null, T0.add({ minutes: 121 }).toString()],
        ]),
      );
      // The day belongs to this Market fixture only; other specs write runs of the other one meanwhile.
      const elsewhere = await value(other, () => list.runs(other));
      expect(elsewhere.filter(({ day }) => day.equals(DAY))).toEqual([]);
    });
  });
});
