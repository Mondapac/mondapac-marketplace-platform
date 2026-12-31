import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LateTransfer,
  PayoutPage,
  PayoutRepository,
  PayoutWithItems,
  SellerPayoutPosition,
  VoidedPart,
} from '../application/ports/payout.repository';
import type { ApprovalMode } from '../domain/payout-terms';
import {
  COUNTED_STATES,
  FREEING_STATES,
  LIVE_STATES,
  type AboveLimitReason,
  type ApprovalReason,
  type Payout,
  type PayoutItem,
  type PayoutSplit,
  type PayoutState,
} from '../domain/payout';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

export interface PayoutRow {
  readonly id: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly grossMinor: bigint;
  readonly nettedMinor: bigint;
  readonly transferMinor: bigint;
  readonly approvalMode: string;
  readonly approvalReason: string | null;
  readonly minimumMinor: bigint;
  readonly slotAt: Date;
  readonly state: string;
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
  readonly approvedTransferMinor: bigint | null;
  readonly transferExecutionId: string | null;
  readonly outcomeCode: string | null;
  readonly instructingAt: Date | null;
  readonly abandonedAt: Date | null;
  readonly createdAt: Date;
  readonly stateChangedAt: Date;
  readonly version: number;
  readonly splitId: string | null;
  readonly partNo: number | null;
  readonly partCount: number | null;
  readonly splitTotalMinor: bigint | null;
  readonly limitMinor: bigint | null;
  readonly aboveLimitReason: string | null;
}

/** The split columns are all set or all empty (CHECK). */
const splitOf = (row: PayoutRow): PayoutSplit | null =>
  row.splitId === null ||
  row.partNo === null ||
  row.partCount === null ||
  row.splitTotalMinor === null ||
  row.limitMinor === null
    ? null
    : {
        id: row.splitId as PayoutSplit['id'],
        partNo: row.partNo,
        partCount: row.partCount,
        total: row.splitTotalMinor,
        limit: row.limitMinor,
      };

/** A stored payout row as the domain reads it (also used by the admin list reader). */
export const toPayout = (row: PayoutRow): Payout => ({
  id: row.id as Id<'Payout'>,
  sellerId: row.sellerId as Id<'Seller'>,
  currency: row.currency,
  gross: row.grossMinor,
  netted: row.nettedMinor,
  transfer: row.transferMinor,
  approvalMode: row.approvalMode as ApprovalMode,
  approvalReason: row.approvalReason as ApprovalReason | null,
  minimum: row.minimumMinor,
  slotAt: toInstant(row.slotAt),
  state: row.state as PayoutState,
  approval:
    row.approvedBy === null || row.approvedAt === null || row.approvedTransferMinor === null
      ? null
      : {
          approvedBy: row.approvedBy as Id<'Account'>,
          approvedAt: toInstant(row.approvedAt),
          approvedTransfer: row.approvedTransferMinor,
        },
  transferExecutionId: row.transferExecutionId,
  outcomeCode: row.outcomeCode,
  instructingAt: orNull(row.instructingAt),
  abandonedAt: orNull(row.abandonedAt),
  createdAt: toInstant(row.createdAt),
  stateChangedAt: toInstant(row.stateChangedAt),
  version: row.version,
  split: splitOf(row),
  aboveLimitReason: row.aboveLimitReason as AboveLimitReason | null,
});

const toItem = (item: { sellerOrderId: string; amountMinor: bigint }): PayoutItem => ({
  sellerOrderId: item.sellerOrderId as Id<'SellerOrder'>,
  amount: item.amountMinor,
});

/** Rows created before the cursor, newest first: `(created_at, id) < (cursor)`. */
const afterCursor = (page: PayoutPage) =>
  page.after === null
    ? {}
    : {
        OR: [
          { createdAt: { lt: toDate(page.after.createdAt) } },
          { createdAt: toDate(page.after.createdAt), id: { lt: page.after.id } },
        ],
      };

/** The journal kinds the application writes; the others come from triggers on the payout. */
export const LATE_KINDS = ['transfer-after-abandon', 'late-transfer-returned'] as const;

const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/**
 * {@link PayoutRepository} on `commission_payouts.payouts` and `payout_items`, scoped by
 * `marketId` in every `where`. A change is a compare-and-set on the state and version the caller
 * read; the table's guard trigger refuses any transition the state machine does not have.
 */
export class PrismaPayoutRepository implements PayoutRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, payout: Payout, items: readonly PayoutItem[]) {
    const tx = this.prisma.tx(market);
    await tx.commissionPayoutsPayout.create({
      data: {
        id: payout.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: payout.sellerId,
        currency: payout.currency,
        grossMinor: payout.gross,
        nettedMinor: payout.netted,
        transferMinor: payout.transfer,
        approvalMode: payout.approvalMode,
        approvalReason: payout.approvalReason,
        minimumMinor: payout.minimum,
        slotAt: toDate(payout.slotAt),
        state: payout.state,
        instructingAt: payout.instructingAt === null ? null : toDate(payout.instructingAt),
        createdAt: toDate(payout.createdAt),
        stateChangedAt: toDate(payout.stateChangedAt),
        version: payout.version,
        splitId: payout.split?.id ?? null,
        partNo: payout.split?.partNo ?? null,
        partCount: payout.split?.partCount ?? null,
        splitTotalMinor: payout.split?.total ?? null,
        limitMinor: payout.split?.limit ?? null,
      },
    });
    // A payout that only gives back what the seller is owed has no seller orders.
    if (items.length === 0) return;
    await tx.commissionPayoutsPayoutItem.createMany({
      data: items.map((item) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        payoutId: payout.id,
        sellerOrderId: item.sellerOrderId,
        sellerId: payout.sellerId,
        currency: payout.currency,
        amountMinor: item.amount,
      })),
    });
  }

  async find(market: MarketContext, id: Id<'Payout'>) {
    const row = await this.prisma
      .tx(market)
      .commissionPayoutsPayout.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toPayout(row);
  }

  async findWithItems(market: MarketContext, id: Id<'Payout'>): Promise<PayoutWithItems | null> {
    const row = await this.prisma.tx(market).commissionPayoutsPayout.findFirst({
      where: { marketId: market.marketId, id },
      include: { items: { orderBy: [{ sellerOrderId: 'asc' }] } },
    });
    if (row === null) return null;
    return {
      payout: toPayout(row),
      items: row.items.map(toItem),
    };
  }

  countItems(market: MarketContext, id: Id<'Payout'>): Promise<number> {
    return this.prisma
      .tx(market)
      .commissionPayoutsPayoutItem.count({ where: { marketId: market.marketId, payoutId: id } });
  }

  async hasCommissionInvoice(market: MarketContext, id: Id<'Payout'>) {
    const row = await this.prisma.tx(market).commissionPayoutsDocument.findFirst({
      where: { marketId: market.marketId, payoutId: id },
      select: { id: true },
    });
    return row !== null;
  }

  async findByTransferExecution(market: MarketContext, transferExecutionId: string) {
    const row = await this.prisma.tx(market).commissionPayoutsPayout.findFirst({
      where: { marketId: market.marketId, transferExecutionId },
    });
    return row === null ? null : toPayout(row);
  }

  async findLive(market: MarketContext, sellerId: Id<'Seller'>) {
    const tx = this.prisma.tx(market);
    const row =
      (await tx.commissionPayoutsPayout.findFirst({
        where: { marketId: market.marketId, sellerId, state: { in: [...LIVE_STATES] } },
      })) ??
      (await tx.commissionPayoutsPayout.findFirst({
        where: { marketId: market.marketId, sellerId, state: 'queued' },
        orderBy: { partNo: 'asc' },
      }));
    return row === null ? null : toPayout(row);
  }

  async findSplit(market: MarketContext, splitId: PayoutSplit['id']) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, splitId },
      include: { items: { orderBy: [{ sellerOrderId: 'asc' }] } },
      orderBy: { partNo: 'asc' },
    });
    return rows.map((row) => ({ payout: toPayout(row), items: row.items.map(toItem) }));
  }

  async hasStoppedSplit(market: MarketContext, sellerId: Id<'Seller'>) {
    const payouts = this.prisma.tx(market).commissionPayoutsPayout;
    const latest = await payouts.findFirst({
      where: { marketId: market.marketId, sellerId, splitId: { not: null } },
      orderBy: NEWEST_FIRST,
      select: { splitId: true, createdAt: true },
    });
    if (latest === null) return false;
    const stopped = await payouts.count({
      where: {
        marketId: market.marketId,
        splitId: latest.splitId,
        state: { in: [...FREEING_STATES] },
      },
    });
    if (stopped === 0) return false;
    const approvedSince = await payouts.count({
      where: {
        marketId: market.marketId,
        sellerId,
        state: 'paid',
        approvedBy: { not: null },
        createdAt: { gt: latest.createdAt },
      },
    });
    return approvedSince === 0;
  }

  async listVoidedParts(
    market: MarketContext,
    since: Temporal.Instant,
    after: VoidedPart | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        state: 'voided',
        splitId: { not: null },
        stateChangedAt: { gte: toDate(after?.voidedAt ?? since) },
        ...(after === null
          ? {}
          : {
              OR: [
                { stateChangedAt: { gt: toDate(after.voidedAt) } },
                { stateChangedAt: toDate(after.voidedAt), id: { gt: after.payoutId } },
              ],
            }),
      },
      orderBy: [{ stateChangedAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, stateChangedAt: true, transferMinor: true, limitMinor: true },
    });
    return rows.map((row) => ({
      payoutId: row.id as Id<'Payout'>,
      voidedAt: toInstant(row.stateChangedAt),
      aboveLimit: row.limitMinor !== null && row.transferMinor > row.limitMinor,
    }));
  }

  async change(market: MarketContext, before: Payout, after: Payout) {
    const changed = await this.prisma.tx(market).commissionPayoutsPayout.updateMany({
      where: {
        marketId: market.marketId,
        id: before.id,
        state: before.state,
        version: before.version,
      },
      data: {
        state: after.state,
        approvedBy: after.approval?.approvedBy ?? null,
        approvedAt: after.approval === null ? null : toDate(after.approval.approvedAt),
        approvedTransferMinor: after.approval?.approvedTransfer ?? null,
        aboveLimitReason: after.aboveLimitReason,
        transferExecutionId: after.transferExecutionId,
        outcomeCode: after.outcomeCode,
        instructingAt: after.instructingAt === null ? null : toDate(after.instructingAt),
        abandonedAt: after.abandonedAt === null ? null : toDate(after.abandonedAt),
        stateChangedAt: toDate(after.stateChangedAt),
        version: after.version,
      },
    });
    return changed.count === 1;
  }

  async position(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPayoutPosition> {
    const tx = this.prisma.tx(market);
    // The items without their payout: as a relation, Prisma asks for the payouts with four
    // parameters per item and refuses the query from 10,922 items on (P2029). A seller has few
    // payouts beside their items, so the counted ones are read as their own list, after the items.
    const items = await tx.commissionPayoutsPayoutItem.findMany({
      where: { marketId: market.marketId, sellerId, freedAt: null },
      select: { sellerOrderId: true, amountMinor: true, payoutId: true },
    });
    const counted = await tx.commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, sellerId, state: { in: [...COUNTED_STATES] } },
      select: { id: true, state: true, nettedMinor: true },
    });
    const late = await tx.commissionPayoutsPayoutPosting.groupBy({
      by: ['currency'],
      where: { marketId: market.marketId, sellerId, kind: { in: [...LATE_KINDS] } },
      _sum: { receivableMinor: true },
    });
    const countedIds = new Set(counted.map((payout) => payout.id));
    const itemAmounts = new Map<Id<'SellerOrder'>, bigint>();
    const takenAmounts = new Map<Id<'SellerOrder'>, bigint>();
    for (const item of items) {
      const key = item.sellerOrderId as Id<'SellerOrder'>;
      itemAmounts.set(key, item.amountMinor);
      if (countedIds.has(item.payoutId)) takenAmounts.set(key, item.amountMinor);
    }
    return {
      itemAmounts,
      takenAmounts,
      nettedTotal: counted.reduce((sum, payout) => sum + payout.nettedMinor, 0n),
      givenBack: counted.reduce(
        (sum, { nettedMinor }) => (nettedMinor < 0n ? sum - nettedMinor : sum),
        0n,
      ),
      lateTransfers: new Map(late.map((row) => [row.currency, row._sum.receivableMinor ?? 0n])),
      hasPaid: counted.some((payout) => payout.state === 'paid'),
    };
  }

  async findLateTransfer(
    market: MarketContext,
    payoutId: Id<'Payout'>,
  ): Promise<LateTransfer | null> {
    return (await this.lateTransfersOf(market, [payoutId])).get(payoutId) ?? null;
  }

  async lateTransfersOf(market: MarketContext, payoutIds: readonly Id<'Payout'>[]) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutPosting.findMany({
      where: {
        marketId: market.marketId,
        payoutId: { in: [...payoutIds] },
        kind: { in: [...LATE_KINDS] },
      },
    });
    const late = new Map<Id<'Payout'>, LateTransfer>();
    for (const arrived of rows) {
      if (arrived.kind !== 'transfer-after-abandon' || arrived.transferExecutionId === null) {
        continue;
      }
      const returns = rows.filter(
        (row) => row.payoutId === arrived.payoutId && row.kind === 'late-transfer-returned',
      );
      late.set(arrived.payoutId as Id<'Payout'>, {
        transferExecutionId: arrived.transferExecutionId,
        amount: arrived.receivableMinor,
        returned: returns.reduce((sum, row) => sum + row.cashMinor, 0n),
        returns: returns.length,
        postedAt: toInstant(arrived.postedAt),
      });
    }
    return late;
  }

  async countedSince(market: MarketContext, sellerId: Id<'Seller'>, after: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        state: { in: [...COUNTED_STATES] },
        createdAt: { gt: toDate(after) },
      },
      select: { nettedMinor: true, transferMinor: true },
    });
    return rows.map((row) => ({ netted: row.nettedMinor, transfer: row.transferMinor }));
  }

  async findMany(market: MarketContext, ids: readonly Id<'Payout'>[]) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toPayout);
  }

  async idsPostedIn(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutPosting.groupBy({
      by: ['payoutId'],
      where: { marketId: market.marketId, postedAt: { gte: toDate(from), lt: toDate(to) } },
    });
    return rows.map(({ payoutId }) => payoutId as Id<'Payout'>);
  }

  async idsNotSentSince(market: MarketContext, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        state: 'not-sent',
        stateChangedAt: { gte: toDate(since) },
      },
      select: { id: true },
    });
    return rows.map(({ id }) => id as Id<'Payout'>);
  }

  async postLateTransfer(
    market: MarketContext,
    payout: Payout,
    transferExecutionId: string,
    at: Temporal.Instant,
  ) {
    await this.postLate(market, payout, {
      kind: 'transfer-after-abandon',
      seq: 1,
      receivable: payout.transfer,
      transferExecutionId,
      at,
    });
  }

  async postLateReturn(
    market: MarketContext,
    payout: Payout,
    late: LateTransfer,
    amount: bigint,
    at: Temporal.Instant,
  ) {
    await this.postLate(market, payout, {
      kind: 'late-transfer-returned',
      seq: late.returns + 1,
      receivable: -amount,
      transferExecutionId: late.transferExecutionId,
      at,
    });
  }

  private async postLate(
    market: MarketContext,
    payout: Payout,
    posting: {
      readonly kind: (typeof LATE_KINDS)[number];
      readonly seq: number;
      readonly receivable: bigint;
      readonly transferExecutionId: string;
      readonly at: Temporal.Instant;
    },
  ) {
    await this.prisma.tx(market).commissionPayoutsPayoutPosting.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        payoutId: payout.id,
        sellerId: payout.sellerId,
        currency: payout.currency,
        kind: posting.kind,
        seq: posting.seq,
        payableMinor: 0n,
        inTransitMinor: 0n,
        receivableMinor: posting.receivable,
        cashMinor: -posting.receivable,
        transferExecutionId: posting.transferExecutionId,
        postedAt: toDate(posting.at),
      },
    });
  }

  async listByState(market: MarketContext, states: readonly PayoutState[], limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, state: { in: [...states] } },
      orderBy: [{ stateChangedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toPayout);
  }

  async listApprovedBySlot(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, state: 'approved' },
      orderBy: [{ slotAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toPayout);
  }

  async findNewest(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).commissionPayoutsPayout.findFirst({
      where: { marketId: market.marketId, sellerId },
      orderBy: NEWEST_FIRST,
    });
    return row === null ? null : toPayout(row);
  }

  async listFenced(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        state: 'not-sent',
        outcomeCode: 'payout-unwound',
      },
      orderBy: NEWEST_FIRST,
      take: limit,
      select: {
        id: true,
        slotAt: true,
        stateChangedAt: true,
        postings: { where: { kind: 'transfer-after-abandon' }, select: { postedAt: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id as Id<'Payout'>,
      slotAt: toInstant(row.slotAt),
      endedAt: toInstant(row.stateChangedAt),
      postedAt: row.postings[0] === undefined ? null : toInstant(row.postings[0].postedAt),
    }));
  }

  async listHistory(market: MarketContext, payoutId: Id<'Payout'>) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutStateHistory.findMany({
      where: { marketId: market.marketId, payoutId },
      orderBy: { version: 'asc' },
    });
    return rows.map((row) => ({
      state: row.toState as PayoutState,
      at: toInstant(row.occurredAt),
      admin: row.actorAccountId as Id<'Account'> | null,
      code: row.code,
    }));
  }

  async sumInstructing(market: MarketContext, currency: string) {
    const sum = await this.prisma.tx(market).commissionPayoutsPayout.aggregate({
      where: { marketId: market.marketId, state: 'instructing', currency },
      _sum: { transferMinor: true },
    });
    return sum._sum.transferMinor ?? 0n;
  }

  async list(
    market: MarketContext,
    filter: { readonly state: PayoutState | null },
    page: PayoutPage,
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        ...(filter.state === null ? {} : { state: filter.state }),
        ...afterCursor(page),
      },
      orderBy: NEWEST_FIRST,
      take: page.limit,
    });
    return rows.map(toPayout);
  }

  async listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    hidden: readonly PayoutState[],
    page: PayoutPage,
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        ...(hidden.length === 0 ? {} : { state: { notIn: [...hidden] } }),
        ...afterCursor(page),
      },
      orderBy: NEWEST_FIRST,
      take: page.limit,
    });
    return rows.map(toPayout);
  }

  async sumTransferredSince(market: MarketContext, since: Temporal.Instant) {
    const sum = await this.prisma.tx(market).commissionPayoutsPayout.aggregate({
      where: {
        marketId: market.marketId,
        state: { in: ['instructed', 'paid'] },
        instructingAt: { gte: toDate(since) },
      },
      _sum: { transferMinor: true },
    });
    return sum._sum.transferMinor ?? 0n;
  }
}
