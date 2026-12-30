import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { settlementOf } from '../application/payout-planning';
import type { HeldMoneyReader } from '../application/ports/held-money.reader';
import {
  BLOCKED_REASONS,
  type BlockedReason,
  type OpenMoney,
  type SellerMoney,
} from '../domain/held-money';
import { isCredit, LEDGER_KINDS, type LedgerKind } from '../domain/ledger';
import { balanceLeft } from '../domain/owed-to-sellers';
import { COUNTED_STATES, UNSENT_NETTING_STATES } from '../domain/payout';
import { toRecord } from './prisma-payout-hold.repository';
import { LATE_KINDS } from './prisma-payout.repository';

/** Sellers read at once: a seller's ledger is read whole, as the payout run reads it. */
const SELLER_CHUNK = 50;
/** Ids in one IN list (a statement takes at most 32,767 parameters). */
const ID_CHUNK = 5000;

type OrderId = Id<'SellerOrder'>;
type SellerId = Id<'Seller'>;

function* chunks<T>(values: readonly T[], size: number): Generator<T[]> {
  for (let start = 0; start < values.length; start += size) yield values.slice(start, start + size);
}

/** The entries' sums per seller order: credits less debits, as `netBySellerOrder` counts them. */
function netsOf<
  G extends { readonly kind: string; readonly _sum: { readonly amount: bigint | null } },
>(
  groups: readonly G[],
  into: (group: G) => Map<OrderId, bigint>,
  orderOf: (group: G) => string,
): void {
  for (const group of groups) {
    if (!(LEDGER_KINDS as readonly string[]).includes(group.kind)) continue;
    const amount = group._sum.amount ?? 0n;
    const nets = into(group);
    const key = orderOf(group) as OrderId;
    nets.set(key, (nets.get(key) ?? 0n) + (isCredit(group.kind as LedgerKind) ? amount : -amount));
  }
}

/** {@link HeldMoneyReader} on Prisma, scoped by `marketId` in every `where`. */
export class PrismaHeldMoneyReader implements HeldMoneyReader {
  constructor(private readonly prisma: PrismaService) {}

  async activeHolds(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutHold.findMany({
      where: { marketId: market.marketId, releasedAt: null },
      orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async blockedSellers(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.findMany({
      where: { marketId: market.marketId, blockReason: { in: [...BLOCKED_REASONS] } },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true, blockReason: true },
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as SellerId,
      reason: row.blockReason as BlockedReason,
    }));
  }

  async sellerMoney(market: MarketContext, sellerIds: readonly SellerId[], currency: string) {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const answer = new Map<SellerId, SellerMoney>();
    for (const chunk of chunks(sellerIds, SELLER_CHUNK)) {
      const sellerId = { in: chunk };
      const groups = await tx.commissionPayoutsLedgerEntry.groupBy({
        by: ['sellerId', 'sellerOrderId', 'kind'],
        where: { marketId, sellerId, currency },
        _sum: { amount: true },
      });
      // As in `position`: the counted payouts as a list of their own, after the items.
      const items = await tx.commissionPayoutsPayoutItem.findMany({
        where: { marketId, sellerId, freedAt: null },
        select: { sellerId: true, sellerOrderId: true, amountMinor: true, payoutId: true },
      });
      // One read, so a payout that is just being sent is in one of the two lists, never in neither.
      const payouts = await tx.commissionPayoutsPayout.findMany({
        where: { marketId, sellerId, state: { in: [...COUNTED_STATES, ...UNSENT_NETTING_STATES] } },
        select: { id: true, sellerId: true, nettedMinor: true, currency: true, state: true },
      });
      const unsentStates = new Set<string>(UNSENT_NETTING_STATES);
      const counted = payouts.filter(({ state }) => !unsentStates.has(state));
      const nettedBy = (some: typeof payouts) => {
        const sums = new Map<string, bigint>();
        for (const payout of some) {
          if (payout.currency !== currency) continue;
          sums.set(payout.sellerId, (sums.get(payout.sellerId) ?? 0n) + payout.nettedMinor);
        }
        return sums;
      };
      const late = await tx.commissionPayoutsPayoutPosting.groupBy({
        by: ['sellerId'],
        where: { marketId, sellerId, currency, kind: { in: [...LATE_KINDS] } },
        _sum: { receivableMinor: true },
      });
      const holds = await tx.commissionPayoutsPayoutHold.findMany({
        where: { marketId, sellerId, releasedAt: null, sellerOrderId: { not: null } },
        select: { sellerOrderId: true },
      });
      const heldOrders = new Set(holds.map((hold) => hold.sellerOrderId!));
      // What these keep back when they are sent is not taken off the seller's other money too.
      const liveNetted = nettedBy(payouts.filter(({ state }) => unsentStates.has(state)));
      const lateBySeller = new Map(late.map((row) => [row.sellerId, row._sum.receivableMinor]));

      const nets = new Map<string, Map<OrderId, bigint>>(chunk.map((id) => [id, new Map()]));
      netsOf(
        groups,
        (group) => nets.get(group.sellerId)!,
        (group) => group.sellerOrderId,
      );
      const countedIds = new Set(counted.map((payout) => payout.id));
      const inPayout = new Set(items.map((item) => item.sellerOrderId));
      const taken = new Map<string, Map<OrderId, bigint>>(chunk.map((id) => [id, new Map()]));
      for (const item of items) {
        if (!countedIds.has(item.payoutId)) continue;
        taken.get(item.sellerId)!.set(item.sellerOrderId as OrderId, item.amountMinor);
      }
      const netted = nettedBy(counted);

      const isOpen = ([id, net]: [OrderId, bigint]) => net > 0n && !inPayout.has(id);
      const openIds = [...nets.values()].flatMap((own) =>
        [...own].filter(isOpen).map(([id]) => id),
      );
      const eligibleAt = new Map<string, Temporal.Instant>();
      for (const ids of chunks(openIds, ID_CHUNK)) {
        const anchors = await tx.commissionPayoutsEligibilityAnchor.findMany({
          where: { marketId, sellerOrderId: { in: ids } },
          select: { sellerOrderId: true, eligibleAt: true },
        });
        for (const anchor of anchors) {
          eligibleAt.set(
            anchor.sellerOrderId,
            Temporal.Instant.fromEpochMilliseconds(anchor.eligibleAt.getTime()),
          );
        }
      }
      for (const id of chunk) {
        const own = [...nets.get(id)!];
        const { balance, onHold } = settlementOf(
          own.map(([sellerOrderId, net]) => ({ sellerOrderId, net })),
          {
            takenAmounts: taken.get(id)!,
            nettedTotal: netted.get(id) ?? 0n,
            lateTransfers: new Map([[currency, lateBySeller.get(id) ?? 0n]]),
          },
          currency,
          heldOrders,
        );
        answer.set(id, {
          open: own.filter(isOpen).map(([sellerOrderId, net]): OpenMoney => ({
            sellerOrderId,
            net,
            eligibleAt: eligibleAt.get(sellerOrderId) ?? null,
          })),
          balance: balanceLeft(balance, liveNetted.get(id) ?? 0n, onHold),
        });
      }
    }
    return answer;
  }

  async orderMoney(market: MarketContext, sellerOrderIds: readonly OrderId[], currency: string) {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const nets = new Map<OrderId, bigint>();
    const inPayout = new Set<string>();
    for (const ids of chunks(sellerOrderIds, ID_CHUNK)) {
      const groups = await tx.commissionPayoutsLedgerEntry.groupBy({
        by: ['sellerOrderId', 'kind'],
        where: { marketId, sellerOrderId: { in: ids }, currency },
        _sum: { amount: true },
      });
      netsOf(
        groups,
        () => nets,
        (group) => group.sellerOrderId,
      );
      const items = await tx.commissionPayoutsPayoutItem.findMany({
        where: { marketId, sellerOrderId: { in: ids }, freedAt: null },
        select: { sellerOrderId: true },
      });
      for (const item of items) inPayout.add(item.sellerOrderId);
    }
    return new Map([...nets].filter(([id, net]) => net > 0n && !inPayout.has(id)));
  }

  async sellerOrdersOf(market: MarketContext, orderId: Id<'Order'>) {
    const groups = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
      by: ['sellerOrderId'],
      where: { marketId: market.marketId, orderId },
    });
    return new Set(groups.map((group) => group.sellerOrderId));
  }
}
