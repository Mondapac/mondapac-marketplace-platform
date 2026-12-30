import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { heldRows } from '../../src/modules/commission-payouts/domain/held-money';
import { LEDGER_KINDS, type LedgerKind } from '../../src/modules/commission-payouts/domain/ledger';
import {
  isBlocked,
  owedToSellers,
  signedBalance,
} from '../../src/modules/commission-payouts/domain/owed-to-sellers';
import type { PayoutState } from '../../src/modules/commission-payouts/domain/payout';
import { planPayout } from '../../src/modules/commission-payouts/domain/payout-planner';
import { PrismaHeldMoneyReader } from '../../src/modules/commission-payouts/infrastructure/prisma-held-money.reader';
import type { OwedToSellerRow } from '../../src/platform/persistence/named-statements';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// `commission-payouts.owed-to-sellers` (accounting PR 2.1) on PostgreSQL, as the application role,
// for both Market fixtures. One statement adds up what the payout run and the Held money page work
// out seller by seller, so each seller here is checked against those two. The database holds other
// files' rows too: only this file's sellers are looked at.

const NOW = Temporal.Instant.from('2026-11-10T00:00:00Z');
const SLOT = NOW.add({ hours: 48 });
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
const DAY = 24;
const at = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);
type Tx = ReturnType<Persistence['service']['tx']>;
/** A seller order in a payout, and what the payout took for it. */
type Item = readonly [string, bigint];
const sum = (items: readonly Item[]) => items.reduce((total, [, amount]) => total + amount, 0n);
const approval = (transfer: bigint) => ({
  approvedBy: randomUUID(),
  approvedAt: at(NOW),
  approvedTransferMinor: transfer,
});
const PATHS: Partial<Record<PayoutState, readonly PayoutState[]>> = {
  approved: ['awaiting-approval', 'approved'],
  instructed: ['instructing', 'instructed'],
  paid: ['instructing', 'instructed', 'paid'],
  failed: ['instructing', 'instructed', 'failed'],
  'not-sent': ['instructing', 'not-sent'],
  voided: ['pending', 'voided'],
};

describe.each(TEST_MARKETS)('the money owed to sellers in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCY[code];
  let db: Persistence;

  beforeAll(() => {
    db = createPersistence();
  });
  afterAll(async () => {
    await db.close();
  });

  const run = async <T>(
    work: (tx: Tx) => Promise<T>,
    target: MarketContext = market,
    readOnly = false,
  ) => {
    const result = await db.unitOfWork.run(
      target,
      async () => ok(await work(db.service.tx(target))),
      { readOnly },
    );
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const scope = (target = market) => ({
    marketId: target.marketId as string,
    tenantId: target.tenantId as string,
  });

  /** One seller's books, written row by row. */
  class Seller {
    readonly id = randomUUID() as Id<'Seller'>;

    async entry(sellerOrderId: string, kind: LedgerKind, amount: bigint, over = {}) {
      await run((tx) =>
        tx.commissionPayoutsLedgerEntry.create({
          data: {
            id: randomUUID(),
            ...scope(),
            sellerId: this.id,
            orderId: randomUUID(),
            sellerOrderId,
            orderLineId: /shipping|dispute|cashback|points/.test(kind) ? null : randomUUID(),
            kind,
            amount,
            currency,
            sourceId: /refund|dispute|cashback|points/.test(kind) ? randomUUID() : null,
            occurredAt: at(NOW),
            recordedAt: at(NOW),
            ...over,
          },
        }),
      );
    }

    /** A seller order worth `net`; `eligibleIn` hours from now, or not delivered. */
    async order(net: bigint, eligibleIn: number | null = -DAY) {
      const sellerOrderId = randomUUID();
      await this.entry(sellerOrderId, 'sale', net + 100n);
      await this.entry(sellerOrderId, 'refund-sale', 100n);
      if (eligibleIn !== null) {
        const eligibleAt = NOW.add({ hours: eligibleIn });
        await run((tx) =>
          tx.commissionPayoutsEligibilityAnchor.create({
            data: {
              ...scope(),
              sellerOrderId,
              sellerId: this.id,
              orderId: randomUUID(),
              deliveredAt: at(eligibleAt.subtract({ hours: 7 * DAY })),
              anchorSource: 'carrier',
              holdDaysApplied: 7,
              eligibleAt: at(eligibleAt),
              recordedAt: at(NOW),
            },
          }),
        );
      }
      return sellerOrderId;
    }

    /** A payout, moved to `state` along the way the database allows. */
    async payout(state: PayoutState, items: readonly Item[], netted = 0n) {
      const path = PATHS[state] ?? [state];
      const id = await run((tx) => this.insert(tx, path[0]!, items, { nettedMinor: netted }));
      for (const [n, next] of path.slice(1).entries()) {
        await run((tx) =>
          tx.commissionPayoutsPayout.updateMany({
            where: { marketId: market.marketId, id },
            data: {
              state: next,
              stateChangedAt: at(NOW),
              version: n + 2,
              ...(next === 'approved' ? approval(sum(items) - netted) : {}),
              ...(next === 'instructed' ? { transferExecutionId: randomUUID() } : {}),
              ...(['voided', 'not-sent', 'failed'].includes(next)
                ? { outcomeCode: 'payout-unwound' }
                : {}),
            },
          }),
        );
      }
      return id;
    }

    /** Two parts of 100 and 50; the second waits for the first. */
    async split(approved: boolean) {
      const parts = [
        [await this.order(100n), 100n],
        [await this.order(50n), 50n],
      ] as const;
      const splitId = randomUUID();
      await run(async (tx) => {
        for (const [n, part] of parts.entries()) {
          await this.insert(tx, n === 0 ? 'awaiting-approval' : 'queued', [part], {
            splitId,
            partNo: n + 1,
            partCount: 2,
            splitTotalMinor: 150n,
            limitMinor: 100n,
            approvalReason: 'above-limit',
          });
        }
      });
      if (!approved) return;
      const by = approval(0n);
      await run(async (tx) => {
        for (const [n, [, amount]] of parts.entries()) {
          await tx.commissionPayoutsPayout.updateMany({
            where: { marketId: market.marketId, splitId, partNo: n + 1 },
            data: {
              ...by,
              approvedTransferMinor: amount,
              ...(n === 0 ? { state: 'approved', version: 2 } : {}),
            },
          });
        }
      });
    }

    private async insert(
      tx: Tx,
      state: PayoutState,
      items: readonly Item[],
      over: { readonly nettedMinor?: bigint } & Record<string, unknown>,
    ) {
      const id = randomUUID();
      const manual = ['awaiting-approval', 'queued'].includes(state);
      await tx.commissionPayoutsPayout.create({
        data: {
          id,
          ...scope(),
          sellerId: this.id,
          currency,
          grossMinor: sum(items),
          nettedMinor: 0n,
          transferMinor: sum(items) - (over.nettedMinor ?? 0n),
          approvalMode: manual ? 'MANUAL' : 'AUTO',
          approvalReason: manual ? 'terms' : null,
          minimumMinor: 1n,
          slotAt: at(NOW),
          state,
          instructingAt: state === 'instructing' ? at(NOW) : null,
          createdAt: at(NOW),
          stateChangedAt: at(NOW),
          version: 1,
          ...over,
        },
      });
      if (items.length === 0) return id;
      await tx.commissionPayoutsPayoutItem.createMany({
        data: items.map(([sellerOrderId, amountMinor]) => ({
          ...scope(),
          payoutId: id,
          sellerOrderId,
          sellerId: this.id,
          currency,
          amountMinor,
        })),
      });
      return id;
    }

    /** A late transfer of a payout given up, or (`back`) its return. */
    async late(payoutId: string, transfer: string, amount: bigint, back = false) {
      const signed = back ? -amount : amount;
      await run((tx) =>
        tx.commissionPayoutsPayoutPosting.create({
          data: {
            ...scope(),
            payoutId,
            kind: back ? 'late-transfer-returned' : 'transfer-after-abandon',
            seq: 1,
            sellerId: this.id,
            currency,
            payableMinor: 0n,
            inTransitMinor: 0n,
            receivableMinor: signed,
            cashMinor: -signed,
            transferExecutionId: transfer,
            postedAt: at(NOW),
          },
        }),
      );
    }

    async hold(sellerOrderId: string | null, reason = 'admin-review') {
      const id = randomUUID();
      await run((tx) =>
        tx.commissionPayoutsPayoutHold.create({
          data: {
            id,
            ...scope(),
            sellerId: this.id,
            sellerOrderId,
            reason,
            origin: 'admin',
            sourceRef: id,
            placedBy: randomUUID(),
            placedAt: at(NOW),
          },
        }),
      );
    }

    async cursor(blockReason: string | null, nextSlotAt: Temporal.Instant | null = SLOT) {
      await run((tx) =>
        tx.commissionPayoutsPayoutScheduleCursor.create({
          data: {
            ...scope(),
            sellerId: this.id,
            lastSlotAt: at(NOW),
            nextSlotAt: nextSlotAt && at(nextSlotAt),
            zone: 'UTC',
            blockReason,
            evaluatedAt: at(NOW),
            updatedAt: at(NOW),
            version: 1,
          },
        }),
      );
    }

    async row(target = market, money: string = currency): Promise<OwedToSellerRow | undefined> {
      const rows = await run(
        () =>
          db.service.namedQuery(target, 'commission-payouts.owed-to-sellers', {
            currency: money,
            now: NOW.toString(),
          }),
        target,
      );
      return rows.find((row) => row.sellerId === this.id);
    }

    /** The seller's parts, checked against the payout planner and the Held money page. */
    async parts() {
      const row = await this.row();
      const reader = new PrismaHeldMoneyReader(db.service);
      const { money, holds, blocked } = await run(
        async () => ({
          money: (await reader.sellerMoney(market, [this.id], currency)).get(this.id)!,
          holds: (await reader.activeHolds(market, 100_000)).filter((h) => h.sellerId === this.id),
          blocked: (await reader.blockedSellers(market, 100_000)).filter(
            (one) => one.sellerId === this.id,
          ),
        }),
        market,
        true,
      );
      if (row === undefined) {
        expect(money).toEqual({ open: [], balance: 0n });
        return undefined;
      }
      const books = {
        ...row,
        nextSlotAt: Temporal.Instant.fromEpochMilliseconds(row.nextSlotAt.getTime()),
      };
      const owed = owedToSellers([books]);
      const open = money.open.reduce((sum, one) => sum + one.net, 0n);
      expect(row.heldOrders + row.dueNow + row.dueBySlot + row.later).toBe(open);
      expect(
        signedBalance({
          owes: row.balance - row.liveNetted,
          gains: row.underpaid,
          heldGains: row.underpaidHeld,
          givenBack: row.givenBack,
        }),
      ).toBe(money.balance);
      // Nothing is lost and nothing counted twice.
      expect(owed.ready + owed.waiting + owed.held + owed.blocked).toBe(
        open - (money.balance - owed.sellersOwe),
      );
      const shown = (kind: 'held' | 'blocked') =>
        heldRows({
          holds,
          blocked: blocked,
          sellers: new Map([[this.id, money]]),
          orders: new Map(),
          now: NOW,
        })
          .filter((one) => one.kind === kind)
          .reduce((sum, one) => sum + one.amountMinor, 0n);
      expect(owed.held).toBe(shown('held'));
      expect(owed.blocked).toBe(shown('blocked'));
      if (!row.sellerHeld && !isBlocked(row.blockReason)) {
        const plan = planPayout({
          items: money.open.map((one) => ({
            id: one.sellerOrderId,
            sellerOrderId: one.sellerOrderId,
            amount: one.net,
            eligibleAt: one.eligibleAt,
          })),
          holds,
          receivable: money.balance,
          credit: -money.balance,
          minimumMinor: 1n,
          now: books.nextSlotAt,
        });
        expect(owed.ready).toBe(plan.transfer);
      }
      return { ...owed, toSend: row.toSend };
    }
  }

  const nothing = {
    ready: 0n,
    waiting: 0n,
    inPayouts: 0n,
    held: 0n,
    blocked: 0n,
    sellersOwe: 0n,
    notScheduled: 0n,
    toSend: 0n,
  };

  it('splits by eligibility and the next slot, and leaves out what is paid', async () => {
    const s = new Seller();
    await s.order(1000n);
    await s.order(200n, DAY);
    await s.order(30n, 5 * DAY);
    await s.order(4n, null);
    await s.payout('paid', [[await s.order(9000n), 9000n]]);
    await s.cursor(null);
    expect(await s.parts()).toEqual({ ...nothing, ready: 1200n, waiting: 34n });
    expect(await s.row(other, CURRENCY[other.marketId as 'AU' | 'ZZ'])).toBeUndefined();
    expect(await s.row(market, 'EUR')).toBeUndefined();
  });

  it('takes a seller without a schedule, or with a past slot, as looked at now', async () => {
    const fresh = new Seller();
    await fresh.order(10n);
    await fresh.order(5n, 1);
    expect(await fresh.parts()).toEqual({ ...nothing, ready: 10n, waiting: 5n });
    const missed = new Seller();
    await missed.order(10n);
    await missed.order(5n, 1);
    await missed.cursor(null, NOW.subtract({ hours: 3 }));
    expect(await missed.parts()).toEqual({ ...nothing, ready: 10n, waiting: 5n });
    expect((await missed.row())!.nextSlotAt).toEqual(at(NOW));
  });

  it('takes a refund after the payout off the next money, and never off another seller', async () => {
    const s = new Seller();
    const paid = await s.order(500n);
    await s.payout('paid', [[paid, 500n]]);
    await s.entry(paid, 'refund-sale', 120n);
    await s.order(100n);
    await s.order(50n, 5 * DAY);
    await s.cursor(null);
    expect(await s.parts()).toEqual({ ...nothing, waiting: 30n });
    await s.entry(paid, 'refund-sale', 100n);
    expect(await s.parts()).toEqual({ ...nothing, sellersOwe: 70n });
  });

  it('counts an order worth less than nothing that was never paid as owed', async () => {
    const s = new Seller();
    await s.entry(randomUUID(), 'refund-sale', 40n);
    await s.order(100n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 60n });
  });

  it('keeps what an unsent payout will keep back off the rest once', async () => {
    const s = new Seller();
    const paid = await s.order(500n);
    await s.payout('paid', [[paid, 500n]]);
    await s.entry(paid, 'refund-sale', 100n);
    const next = await s.order(300n);
    await s.payout('awaiting-approval', [[next, 300n]], 100n);
    await s.order(70n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 70n, inPayouts: 200n });
    // A refund on an order an unsent payout took: the payout stands until the run looks again.
    await s.entry(next, 'refund-sale', 50n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 70n, inPayouts: 200n });
  });

  it('counts unsent payouts, and which of them wait for no approval', async () => {
    const sums: Record<string, bigint | undefined> = {};
    for (const state of ['pending', 'awaiting-approval', 'approved', 'instructing'] as const) {
      const s = new Seller();
      await s.payout(state, [[await s.order(90n), 90n]]);
      const parts = await s.parts();
      expect(parts?.inPayouts).toBe(90n);
      sums[state] = parts?.toSend;
    }
    expect(sums).toEqual({
      pending: 90n,
      'awaiting-approval': 0n,
      approved: 90n,
      instructing: 90n,
    });
    for (const state of ['instructed', 'paid'] as const) {
      const s = new Seller();
      await s.payout(state, [[await s.order(90n), 90n]]);
      expect(await s.row()).toBeUndefined();
    }
  });

  it('counts the queued parts of a split, approved or not', async () => {
    for (const approved of [true, false]) {
      const s = new Seller();
      await s.split(approved);
      const parts = await s.parts();
      expect([parts?.inPayouts, parts?.toSend]).toEqual([150n, approved ? 150n : 0n]);
    }
  });

  it('counts the orders of a payout that did not pay as open again', async () => {
    const s = new Seller();
    const freed = await s.order(80n);
    await s.payout('failed', [[freed, 80n]]);
    await s.payout('voided', [[freed, 80n]]);
    expect(await s.parts()).toEqual({ ...nothing, ready: 80n });
    await s.payout('paid', [[freed, 80n]]);
    expect(await s.row()).toBeUndefined();
  });

  it('counts a late transfer as owed, and no more once it is returned', async () => {
    const s = new Seller();
    const freed = await s.order(300n);
    const payout = await s.payout('not-sent', [[freed, 300n]]);
    const transfer = randomUUID();
    await s.late(payout, transfer, 300n);
    await s.order(20n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 20n });
    await s.late(payout, transfer, 300n, true);
    expect(await s.parts()).toEqual({ ...nothing, ready: 320n });
  });

  it('counts as ready what was kept back too much, and what a paid order is worth more now', async () => {
    const s = new Seller();
    const paid = await s.order(500n);
    await s.payout('paid', [[paid, 500n]]);
    await s.entry(paid, 'dispute-debit', 100n);
    await s.payout('paid', [[await s.order(400n), 400n]], 100n);
    expect(await s.row()).toBeUndefined();
    await s.entry(paid, 'dispute-reinstate', 100n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 100n });
    await s.entry(paid, 'dispute-reinstate', 7n);
    expect(await s.parts()).toEqual({ ...nothing, ready: 107n });
    // While a hold is on that order, only what it is worth more waits.
    await s.hold(paid);
    expect(await s.parts()).toEqual({ ...nothing, ready: 100n, notScheduled: 7n });
    // A payout that gives it back settles it.
    await s.payout('paid', [], -100n);
    expect(await s.parts()).toEqual({ ...nothing, notScheduled: 7n });
  });

  it('counts a held order once, whatever holds are on it', async () => {
    const s = new Seller();
    const held = await s.order(1000n);
    await s.order(200n);
    await s.order(30n, 5 * DAY);
    await s.hold(held);
    await s.hold(held, 'bank-change');
    await s.cursor(null);
    expect(await s.parts()).toEqual({ ...nothing, held: 1000n, ready: 200n, waiting: 30n });
    await s.hold(null);
    expect(await s.parts()).toEqual({ ...nothing, held: 1230n });
  });

  it('shows what is due of a seller the last run could not pay as blocked', async () => {
    const s = new Seller();
    await s.order(1000n);
    await s.order(200n, DAY);
    await s.cursor('account-not-ready');
    expect(await s.parts()).toEqual({ ...nothing, blocked: 1000n, waiting: 200n });
    const waits = new Seller();
    await waits.order(60n);
    await waits.cursor('awaiting-approval');
    expect(await waits.parts()).toEqual({ ...nothing, ready: 60n });
  });

  it('adds up every kind of ledger entry with the sign the module gives it', async () => {
    const s = new Seller();
    const sellerOrderId = randomUUID();
    for (const kind of LEDGER_KINDS) {
      const rated = /-tax$|commission$/.test(kind);
      await s.entry(sellerOrderId, kind, 10n, rated ? { rateBps: 1000, baseAmount: 100n } : {});
    }
    await s.entry(sellerOrderId, 'sale', 500n);
    // `parts` compares with the reader that uses `isCredit`.
    expect((await s.parts())?.waiting).toBe(500n);
  });

  it('agrees with the planner and the Held money page over a mix of books', async () => {
    // A fixed sequence, so a failure is the same one each time.
    let seed = 7;
    const pick = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const states: readonly PayoutState[] = ['paid', 'instructed', 'voided', 'failed', 'not-sent'];
    for (let n = 0; n < 12; n += 1) {
      const s = new Seller();
      for (let batch = 0; batch < 3; batch += 1) {
        const net = BigInt(100 + pick(900));
        const sellerOrderId = await s.order(net, [-DAY, DAY, 5 * DAY, null][pick(4)]);
        const state = [...states, 'none'][pick(6)] as PayoutState | 'none';
        if (state !== 'none') {
          await s.payout(state, [[sellerOrderId, net]], BigInt(pick(50)));
        }
        if (pick(3) === 0) await s.entry(sellerOrderId, 'refund-sale', BigInt(1 + pick(1200)));
        if (pick(6) === 0) await s.hold(sellerOrderId);
      }
      if (pick(8) === 0) await s.hold(null);
      if (pick(3) > 0) await s.cursor([null, 'below-minimum', 'payouts-paused'][pick(3)]!);
      await s.parts();
    }
  });
});
