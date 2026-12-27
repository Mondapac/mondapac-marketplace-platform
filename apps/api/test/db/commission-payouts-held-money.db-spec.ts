import { randomUUID } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { LedgerKind } from '../../src/modules/commission-payouts/domain/ledger';
import { moveTo, openPayout } from '../../src/modules/commission-payouts/domain/payout';
import { PrismaEligibilityAnchorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-eligibility-anchor.repository';
import { PrismaHeldMoneyReader } from '../../src/modules/commission-payouts/infrastructure/prisma-held-money.reader';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The Held money reads (accounting PR 2.2) on PostgreSQL, as the application role, for both Market
// fixtures: active holds only, the sellers the payout run could not pay, what is left of each
// order after a payout took some, and that another Market's rows never show. The database holds
// other files' rows too, so the Market-wide reads are narrowed to this file's sellers.

const T0 = Temporal.Instant.from('2026-11-03T00:00:00Z');
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
const ALL = 100_000;

describe.each(TEST_MARKETS)('the Held money reads in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let reader: PrismaHeldMoneyReader;

  beforeAll(() => {
    db = createPersistence();
    reader = new PrismaHeldMoneyReader(db.service);
  });
  afterAll(async () => {
    await db.close();
  });

  const run = async <T>(target: MarketContext, work: () => Promise<T>, readOnly = false) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const read = <T>(target: MarketContext, work: () => Promise<T>) => run(target, work, true);
  const seller = () => randomUUID() as Id<'Seller'>;
  const order = () => ({
    orderId: randomUUID() as Id<'Order'>,
    sellerOrderId: randomUUID() as Id<'SellerOrder'>,
  });

  const entry = (
    sellerId: Id<'Seller'>,
    of: ReturnType<typeof order>,
    kind: LedgerKind,
    amount: bigint,
    target = market,
  ) =>
    run(target, () =>
      new PrismaLedgerRepository(db.service).append(target, [
        {
          id: randomUUID() as Id<'LedgerEntry'>,
          sellerId,
          ...of,
          orderLineId: kind === 'shipping' ? null : (randomUUID() as Id<'OrderLine'>),
          kind,
          amount: money(amount, CURRENCY[target.marketId as 'AU' | 'ZZ']),
          rateBps: null,
          baseAmount: null,
          sourceId: kind.startsWith('refund') ? randomUUID() : null,
          occurredAt: T0,
          recordedAt: T0,
        } as never,
      ]),
    );
  const hold = async (sellerId: Id<'Seller'>, placedAt: Temporal.Instant, released = false) => {
    const id = randomUUID() as Id<'PayoutHold'>;
    const holds = new PrismaPayoutHoldRepository(db.service);
    await run(market, () =>
      holds.insertIfAbsent(market, {
        id,
        sellerId,
        sellerOrderId: randomUUID() as Id<'SellerOrder'>,
        reason: 'admin-review',
        origin: 'admin',
        sourceRef: id,
        placedBy: randomUUID() as Id<'Account'>,
        placedAt,
        releasedAt: null,
        releasedBy: null,
        releaseReason: null,
      }),
    );
    if (released) {
      const release = {
        releasedAt: placedAt.add({ hours: 1 }),
        releasedBy: randomUUID() as Id<'Account'>,
        reason: 'review-complete',
      } as const;
      expect(await run(market, () => holds.release(market, id, release))).toBe(true);
    }
    return id;
  };

  it('reads the active holds, the oldest first, and never a released one or another Market', async () => {
    const s = seller();
    const late = await hold(s, T0.add({ hours: 2 }));
    const early = await hold(s, T0);
    await hold(s, T0, true);
    const mine = async (target: MarketContext) =>
      (await read(target, () => reader.activeHolds(target, ALL)))
        .filter((one) => one.sellerId === s)
        .map((one) => one.id);
    expect(await mine(market)).toEqual([early, late]);
    expect(await mine(other)).toEqual([]);
    expect(await read(market, () => reader.activeHolds(market, 1))).toHaveLength(1);
  });

  it('reads the sellers the last payout run could not pay, with why', async () => {
    const cursors = new PrismaPayoutCursorRepository(db.service);
    const blocked = seller();
    const idle = seller();
    for (const [sellerId, blockReason] of [
      [blocked, 'account-not-ready'],
      [idle, null],
    ] as const) {
      await run(market, async () => {
        await cursors.ensure(market, sellerId, T0);
        await cursors.save(
          market,
          sellerId,
          { lastSlotAt: T0, nextSlotAt: null, zone: 'UTC', blockReason, evaluatedAt: T0 },
          T0,
        );
      });
    }
    const all = await read(market, () => reader.blockedSellers(market, ALL));
    expect(all.filter((one) => [blocked, idle].includes(one.sellerId))).toEqual([
      { sellerId: blocked, reason: 'account-not-ready' },
    ]);
    const elsewhere = await read(other, () => reader.blockedSellers(other, ALL));
    expect(elsewhere.some((one) => one.sellerId === blocked)).toBe(false);
  });

  it('works out what is left of each order: not the paid ones, less what the seller owes', async () => {
    const s = seller();
    const [due, taken, owed] = [order(), order(), order()];
    await entry(s, due, 'sale', 900n);
    await entry(s, due, 'shipping', 100n);
    await entry(s, due, 'refund-sale', 250n);
    await entry(s, taken, 'sale', 7000n);
    await entry(s, owed, 'refund-sale', 40n);
    await entry(s, due, 'sale', 5n, other);
    const eligibleAt = T0.add({ hours: 24 * 7 });
    await run(market, async () => {
      await new PrismaEligibilityAnchorRepository(db.service).insertIfAbsent(market, {
        ...due,
        sellerId: s,
        deliveredAt: T0,
        source: 'seller-click',
        holdDaysApplied: 7,
        eligibleAt,
        recordedAt: T0,
      });
      const items = [{ sellerOrderId: taken.sellerOrderId, amount: 7000n }];
      await new PrismaPayoutRepository(db.service).insert(
        market,
        openPayout({
          id: randomUUID() as Id<'Payout'>,
          sellerId: s,
          currency: CURRENCY[code],
          items,
          netted: 0n,
          approvalMode: 'AUTO',
          firstPayout: false,
          minimum: 1n,
          slotAt: T0,
          now: T0,
        }),
        items,
      );
    });
    const nobody = seller();
    const money = await read(market, () => reader.sellerMoney(market, [s, nobody], CURRENCY[code]));
    expect(money.get(s)).toEqual({
      open: [{ sellerOrderId: due.sellerOrderId, net: 750n, eligibleAt }],
      receivable: 40n,
    });
    expect(money.get(nobody)).toEqual({ open: [], receivable: 0n });

    const ids = [due, taken, owed].map((one) => one.sellerOrderId);
    expect(await read(market, () => reader.orderMoney(market, ids, CURRENCY[code]))).toEqual(
      new Map([[due.sellerOrderId, 750n]]),
    );
    expect(await read(market, () => reader.sellerOrdersOf(market, due.orderId))).toEqual(
      new Set([due.sellerOrderId]),
    );
    expect((await read(other, () => reader.sellerOrdersOf(other, taken.orderId))).size).toBe(0);
  });

  it('counts a transfer that arrived after its payout was given up as owed, as the run does', async () => {
    const s = seller();
    const open = order();
    await entry(s, open, 'sale', 900n);
    const payouts = new PrismaPayoutRepository(db.service);
    const items = [{ sellerOrderId: randomUUID() as Id<'SellerOrder'>, amount: 300n }];
    const payout = openPayout({
      id: randomUUID() as Id<'Payout'>,
      sellerId: s,
      currency: CURRENCY[code],
      items,
      netted: 0n,
      approvalMode: 'AUTO',
      firstPayout: false,
      minimum: 1n,
      slotAt: T0,
      now: T0,
    });
    const ended = moveTo(payout, 'not-sent', T0.add({ minutes: 5 }), {
      outcomeCode: 'payout-unwound',
    });
    await run(market, () => payouts.insert(market, payout, items));
    await run(market, () => payouts.change(market, payout, ended));
    await run(market, () =>
      payouts.postLateTransfer(market, ended, randomUUID(), T0.add({ minutes: 10 })),
    );
    const money = await read(market, () => reader.sellerMoney(market, [s], CURRENCY[code]));
    expect(money.get(s)).toEqual({
      open: [{ sellerOrderId: open.sellerOrderId, net: 900n, eligibleAt: null }],
      receivable: 300n,
    });
  });
});
