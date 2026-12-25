import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AccountRefundQuery,
  AccountRefundSort,
  CreditNoteRecord,
  PendingRefund,
  RefundForLedger,
  RefundLimits,
  RefundRepository,
  SellerRefundGuard,
} from '../application/ports/refund.repository';
import type { RefundLimit } from '../domain/refund-limits';
import type { Fulfilment, LedgerState, OrderStatus, PaymentState } from '../domain/order';
import { ledgerLineAmount } from '../domain/discounts';
import type {
  LossBearer,
  LossReasonCode,
  Refund,
  RefundActor,
  RefundReason,
  RefundState,
  RefundTarget,
} from '../domain/refund';
import { SELLER_UNAVAILABLE_REASON } from '../domain/refund';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface LimitRow {
  readonly id: string;
  readonly sellerId: string | null;
  readonly maxCount: number;
  readonly maxAmount: bigint;
  readonly currency: string;
  readonly version: number;
  readonly updatedAt: Date;
  readonly updatedByAccountId: string;
}

function toLimit(row: LimitRow): RefundLimit {
  return {
    id: row.id as Id<'SellerRefundLimit'>,
    sellerId: row.sellerId as Id<'Seller'> | null,
    maxCount: row.maxCount,
    maxAmount: { amount: row.maxAmount, currency: row.currency },
    version: row.version,
    updatedAt: toInstant(row.updatedAt),
    updatedBy: row.updatedByAccountId as Id<'Account'>,
  };
}

interface RefundRow {
  readonly id: string;
  readonly orderId: string;
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly grossAmount: bigint;
  readonly creditAmount: bigint;
  readonly cardSettledAt: Date | null;
  readonly taxAmount: bigint;
  readonly shippingGrossAmount: bigint;
  readonly shippingBefore: bigint;
  readonly shippingTaxAmount: bigint;
  readonly shippingTaxRateBps: number | null;
  readonly shippingTaxInclusive: boolean | null;
  readonly reason: string;
  readonly lossBearer: string;
  readonly lossReasonCode: string | null;
  readonly actorPopulation: string;
  readonly actorAccountId: string | null;
  readonly state: string;
  readonly stripeIdempotencyKey: string;
  readonly stripeRefundId: string | null;
  readonly attempts: number;
  readonly requestedAt: Date;
  readonly settledAt: Date | null;
  readonly lines: readonly {
    readonly orderLineId: string;
    readonly quantity: number;
    readonly lineQuantity: number;
    readonly unitsBefore: number;
    readonly grossAmount: bigint;
    readonly taxAmount: bigint;
    readonly taxRateBps: number;
    readonly taxInclusive: boolean;
  }[];
}

function toRefund(row: RefundRow): Refund {
  return {
    id: row.id as Id<'Refund'>,
    orderId: row.orderId as Id<'Order'>,
    sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
    sellerId: row.sellerId as Id<'Seller'>,
    currency: row.currency,
    gross: row.grossAmount,
    credit: row.creditAmount,
    tax: row.taxAmount,
    shipping:
      row.shippingGrossAmount === 0n
        ? null
        : {
            gross: row.shippingGrossAmount,
            tax: row.shippingTaxAmount,
            taxRateBps: row.shippingTaxRateBps!,
            taxInclusive: row.shippingTaxInclusive!,
            before: row.shippingBefore,
          },
    reason: row.reason as RefundReason,
    lossBearer: row.lossBearer as LossBearer,
    lossReasonCode: row.lossReasonCode as LossReasonCode | null,
    actor:
      row.actorPopulation === 'system'
        ? { population: 'system', accountId: null }
        : {
            population: row.actorPopulation as Exclude<RefundActor['population'], 'system'>,
            accountId: row.actorAccountId as Id<'Account'>,
          },
    state: row.state as RefundState,
    stripeIdempotencyKey: row.stripeIdempotencyKey,
    stripeRefundId: row.stripeRefundId,
    cardSettledAt: row.cardSettledAt === null ? null : toInstant(row.cardSettledAt),
    attempts: row.attempts,
    requestedAt: toInstant(row.requestedAt),
    settledAt: row.settledAt === null ? null : toInstant(row.settledAt),
    lines: [...row.lines]
      .sort((a, b) => a.orderLineId.localeCompare(b.orderLineId))
      .map((l) => ({
        orderLineId: l.orderLineId as Id<'OrderLine'>,
        quantity: l.quantity,
        lineQuantity: l.lineQuantity,
        unitsBefore: l.unitsBefore,
        gross: l.grossAmount,
        tax: l.taxAmount,
        taxRateBps: l.taxRateBps,
        taxInclusive: l.taxInclusive,
      })),
  };
}

/**
 * {@link RefundRepository} on `ordering.refunds`, `refund_lines`, `credit_notes` and the refunded
 * sum of `seller_orders`, through the Market-scoped client with `marketId` at the top level of
 * every `where`.
 */
/** The refunds of one customer's orders, as the customer page's Refunds list filters them. */
function accountRefundsWhere(
  market: MarketContext,
  query: AccountRefundQuery,
): Prisma.OrderingRefundWhereInput {
  return {
    marketId: market.marketId,
    sellerOrder: { is: { order: { is: { accountId: query.accountId } } } },
    ...(query.states === null ? {} : { state: { in: [...query.states] } }),
    ...(query.reasons === null ? {} : { reason: { in: [...query.reasons] } }),
    ...(query.from === null && query.to === null
      ? {}
      : {
          requestedAt: {
            ...(query.from === null ? {} : { gte: new Date(query.from.epochMilliseconds) }),
            ...(query.to === null ? {} : { lt: new Date(query.to.epochMilliseconds) }),
          },
        }),
  };
}

export class PrismaRefundRepository implements RefundRepository {
  constructor(private readonly prisma: PrismaService) {}

  findTarget(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    orderId: Id<'Order'>,
  ): Promise<RefundTarget | null> {
    return this.target(market, { id: sellerOrderId, orderId });
  }

  findSellerTarget(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    sellerId: Id<'Seller'>,
  ): Promise<RefundTarget | null> {
    return this.target(market, { id: sellerOrderId, sellerId });
  }

  async listOfSellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    sellerId: Id<'Seller'>,
  ): Promise<readonly Refund[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.orderingRefund.findMany({
      where: { marketId: market.marketId, sellerOrderId, sellerId },
      include: { lines: true },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(toRefund);
  }

  async findById(market: MarketContext, refundId: Id<'Refund'>): Promise<Refund | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.orderingRefund.findFirst({
      where: { marketId: market.marketId, id: refundId },
      include: { lines: true },
    });
    return row === null ? null : toRefund(row);
  }

  async findByIds(market: MarketContext, refundIds: readonly Id<'Refund'>[]) {
    if (refundIds.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: { marketId: market.marketId, id: { in: [...refundIds] } },
      include: { lines: true },
    });
    return rows.map(toRefund);
  }

  async guardSellerRefunds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
    since: Temporal.Instant,
  ): Promise<SellerRefundGuard> {
    const tx = this.prisma.tx(market);
    // Made with INSERT ... ON CONFLICT DO NOTHING, which waits for another unit inserting the same
    // row and never raises a unique violation (an upsert with this where is a read then an
    // insert in Prisma); then locked by the update until the unit ends. A second seller refund
    // of the same seller waits here, then counts this one (READ COMMITTED: a fresh snapshot).
    await tx.orderingSellerRefundGuard.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId,
          checkedAt: toDate(at),
          lastAlertedAt: null,
          alerts: 0,
        },
      ],
      skipDuplicates: true,
    });
    const locked = await tx.orderingSellerRefundGuard.updateMany({
      where: { marketId: market.marketId, sellerId },
      data: { checkedAt: toDate(at) },
    });
    if (locked.count !== 1) throw new Error('ordering: the seller refund guard row is missing');
    const limits = await this.findRefundLimits(market, sellerId);
    const used = await tx.orderingRefund.aggregate({
      where: {
        marketId: market.marketId,
        sellerId,
        actorPopulation: 'seller',
        // Only units the seller marked unavailable count: a rejection (seller accept flow) refunds
        // an order the seller never accepted, which the deadline would cancel anyway (Hassan).
        reason: SELLER_UNAVAILABLE_REASON,
        state: { not: 'failed' },
        requestedAt: { gt: toDate(since) },
      },
      _count: { _all: true },
      _sum: { grossAmount: true },
    });
    return {
      ...limits,
      usage: { count: used._count._all, amount: used._sum.grossAmount ?? 0n },
    };
  }

  async noteRefundLimitAlert(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
    since: Temporal.Instant,
  ): Promise<number | null> {
    const tx = this.prisma.tx(market);
    const made = await tx.orderingSellerRefundGuard.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId,
          checkedAt: toDate(at),
          lastAlertedAt: toDate(at),
          alerts: 1,
        },
      ],
      skipDuplicates: true,
    });
    if (made.count === 1) return 1;
    const raised = await tx.orderingSellerRefundGuard.updateManyAndReturn({
      where: {
        marketId: market.marketId,
        sellerId,
        OR: [{ lastAlertedAt: null }, { lastAlertedAt: { lte: toDate(since) } }],
      },
      data: { lastAlertedAt: toDate(at), alerts: { increment: 1 } },
      select: { alerts: true },
    });
    return raised.length === 1 ? raised[0]!.alerts : null;
  }

  async findRefundLimits(
    market: MarketContext,
    sellerId: Id<'Seller'> | null,
  ): Promise<RefundLimits> {
    const tx = this.prisma.tx(market);
    const rows = await tx.orderingSellerRefundLimit.findMany({
      where: {
        marketId: market.marketId,
        OR: [{ sellerId: null }, ...(sellerId === null ? [] : [{ sellerId }])],
      },
      take: 2,
    });
    const own = rows.find((row) => row.sellerId !== null) ?? null;
    const marketDefault = rows.find((row) => row.sellerId === null) ?? null;
    return {
      own: own === null ? null : toLimit(own),
      marketDefault: marketDefault === null ? null : toLimit(marketDefault),
    };
  }

  async saveRefundLimit(
    market: MarketContext,
    limit: RefundLimit,
    expectedVersion: number,
  ): Promise<'saved' | 'stale'> {
    const tx = this.prisma.tx(market);
    const values = {
      maxCount: limit.maxCount,
      maxAmount: limit.maxAmount.amount,
      currency: limit.maxAmount.currency,
      updatedAt: toDate(limit.updatedAt),
      updatedByAccountId: limit.updatedBy,
    };
    if (expectedVersion === 0) {
      // ON CONFLICT DO NOTHING: a default or seller cap another admin set first is `stale`.
      const made = await tx.orderingSellerRefundLimit.createMany({
        data: [
          {
            id: limit.id,
            marketId: market.marketId,
            tenantId: market.tenantId,
            sellerId: limit.sellerId,
            version: 1,
            ...values,
          },
        ],
        skipDuplicates: true,
      });
      return made.count === 1 ? 'saved' : 'stale';
    }
    const changed = await tx.orderingSellerRefundLimit.updateMany({
      where: { marketId: market.marketId, sellerId: limit.sellerId, version: expectedVersion },
      data: { ...values, version: expectedVersion + 1 },
    });
    return changed.count === 1 ? 'saved' : 'stale';
  }

  async removeRefundLimit(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    expectedVersion: number,
  ): Promise<'removed' | 'stale'> {
    const tx = this.prisma.tx(market);
    const removed = await tx.orderingSellerRefundLimit.deleteMany({
      where: { marketId: market.marketId, sellerId, version: expectedVersion },
    });
    return removed.count === 1 ? 'removed' : 'stale';
  }

  private async target(
    market: MarketContext,
    where: {
      readonly id: Id<'SellerOrder'>;
      readonly orderId?: Id<'Order'>;
      readonly sellerId?: Id<'Seller'>;
    },
  ): Promise<RefundTarget | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.orderingSellerOrder.findFirst({
      where: { marketId: market.marketId, ...where },
      include: {
        order: true,
        lines: true,
        refunds: { where: { state: { not: 'failed' } }, include: { lines: true } },
      },
    });
    if (row === null) return null;
    const refundedUnits = new Map<Id<'OrderLine'>, number>();
    const succeededUnits = new Map<Id<'OrderLine'>, number>();
    let refundedShipping = 0n;
    for (const refund of row.refunds) {
      refundedShipping += refund.shippingGrossAmount;
      for (const line of refund.lines) {
        const id = line.orderLineId as Id<'OrderLine'>;
        refundedUnits.set(id, (refundedUnits.get(id) ?? 0) + line.quantity);
        if (refund.state === 'succeeded') {
          succeededUnits.set(id, (succeededUnits.get(id) ?? 0) + line.quantity);
        }
      }
    }
    return {
      orderId: row.orderId as Id<'Order'>,
      sellerOrderId: row.id as Id<'SellerOrder'>,
      sellerId: row.sellerId as Id<'Seller'>,
      currency: row.order.currency,
      orderStatus: row.order.status as OrderStatus,
      paymentState: row.order.paymentState as PaymentState,
      paymentIntentId: row.order.stripePaymentIntentId,
      fulfilment: row.fulfilment as Fulfilment,
      readyAt: row.readyAt === null ? null : toInstant(row.readyAt),
      // The delivery price the buyer paid: net of its discount (package T2).
      shipping: row.shippingAmount - row.shippingDiscountAmount,
      shippingTax: row.shippingTaxAmount,
      shippingTaxRateBps: row.shippingTaxRateBps,
      shippingTaxInclusive: row.shippingTaxInclusive,
      total: row.totalAmount,
      refunded: row.refundedAmount,
      credit: row.creditAmount,
      refundedCredit: row.refundedCreditAmount,
      refundCount: row.refunds.length,
      pending: row.refunds.some((refund) => refund.state === 'pending'),
      lines: [...row.lines]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((l) => ({
          id: l.id as Id<'OrderLine'>,
          quantity: l.quantity,
          unitAmount: l.unitAmount,
          lineAmount: l.lineAmount,
          discountAmount: l.discountAmount,
          taxInclusive: l.taxInclusive,
          taxRateBps: l.taxRateBps,
          taxAmount: l.taxAmount,
        })),
      refundedUnits,
      succeededUnits,
      refundedShipping,
    };
  }

  async listForOrder(market: MarketContext, orderId: Id<'Order'>) {
    const tx = this.prisma.tx(market);
    // Through the order's seller orders, so the read uses the (market_id, seller_order_id) index.
    const sellerOrders = await tx.orderingSellerOrder.findMany({
      where: { marketId: market.marketId, orderId },
      select: { id: true },
    });
    if (sellerOrders.length === 0) return [];
    const rows = await tx.orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: sellerOrders.map((s) => s.id) },
      },
      include: { lines: true, creditNote: { select: { id: true } } },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      refund: toRefund(row),
      creditNoteId: (row.creditNote?.id ?? null) as Id<'CreditNote'> | null,
    }));
  }

  async listForAccount(market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        sellerOrder: { is: { order: { is: { accountId } } } },
      },
      include: { lines: true, creditNote: { select: { id: true } } },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      refund: toRefund(row),
      creditNoteId: (row.creditNote?.id ?? null) as Id<'CreditNote'> | null,
    }));
  }

  async pageForAccount(
    market: MarketContext,
    query: AccountRefundQuery,
    order: { readonly sort: AccountRefundSort; readonly direction: 'asc' | 'desc' },
    window: { readonly offset: number; readonly limit: number },
  ) {
    const { direction } = order;
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: accountRefundsWhere(market, query),
      include: { lines: true, creditNote: { select: { id: true } } },
      orderBy:
        order.sort === 'amount'
          ? [{ grossAmount: direction }, { requestedAt: direction }, { id: direction }]
          : [{ requestedAt: direction }, { id: direction }],
      skip: window.offset,
      take: window.limit,
    });
    return rows.map((row) => ({
      refund: toRefund(row),
      creditNoteId: (row.creditNote?.id ?? null) as Id<'CreditNote'> | null,
    }));
  }

  countForAccount(market: MarketContext, query: AccountRefundQuery): Promise<number> {
    return this.prisma
      .tx(market)
      .orderingRefund.count({ where: accountRefundsWhere(market, query) });
  }

  async reserve(
    market: MarketContext,
    refund: Refund,
    expectedRefunded: bigint,
    options?: { readonly whileNotReady?: boolean },
  ): Promise<'saved' | 'stale'> {
    const tx = this.prisma.tx(market);
    const next = expectedRefunded + refund.gross;
    const raisable = {
      marketId: market.marketId,
      id: refund.sellerOrderId,
      refundedAmount: expectedRefunded,
      ...(options?.whileNotReady === true ? { fulfilment: 'to-ship', readyAt: null } : {}),
      order: { is: { status: 'confirmed', paymentState: 'captured' } },
    };
    // `refunded_in_full` turns true in the same statement that brings the refunded gross to the
    // total (a CHECK holds the two together), so a raise to the total is its own statement. The
    // credit part follows the gross: the refunded sum as read decides how it was split.
    const credit =
      refund.credit === 0n ? {} : { refundedCreditAmount: { increment: refund.credit } };
    const raised =
      (
        await tx.orderingSellerOrder.updateMany({
          where: { ...raisable, totalAmount: { not: next } },
          data: { refundedAmount: next, ...credit },
        })
      ).count ||
      (
        await tx.orderingSellerOrder.updateMany({
          where: { ...raisable, totalAmount: next },
          data: { refundedAmount: next, refundedInFull: true, ...credit },
        })
      ).count;
    if (raised === 0) return 'stale';
    // The raise holds the seller order's row lock, so this read sees every refund that became
    // pending before it; `stale` rolls the raise back with the unit (never a unique-index 500).
    const pending = await tx.orderingRefund.findFirst({
      where: { marketId: market.marketId, sellerOrderId: refund.sellerOrderId, state: 'pending' },
      select: { id: true },
    });
    if (pending !== null) return 'stale';
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.orderingRefund.create({
      data: {
        id: refund.id,
        ...scope,
        orderId: refund.orderId,
        sellerOrderId: refund.sellerOrderId,
        sellerId: refund.sellerId,
        currency: refund.currency,
        grossAmount: refund.gross,
        creditAmount: refund.credit,
        taxAmount: refund.tax,
        shippingGrossAmount: refund.shipping?.gross ?? 0n,
        shippingBefore: refund.shipping?.before ?? 0n,
        shippingTaxAmount: refund.shipping?.tax ?? 0n,
        shippingTaxRateBps: refund.shipping?.taxRateBps ?? null,
        shippingTaxInclusive: refund.shipping?.taxInclusive ?? null,
        reason: refund.reason,
        lossBearer: refund.lossBearer,
        lossReasonCode: refund.lossReasonCode,
        actorPopulation: refund.actor.population,
        actorAccountId: refund.actor.accountId,
        state: refund.state,
        stripeIdempotencyKey: refund.stripeIdempotencyKey,
        stripeRefundId: refund.stripeRefundId,
        cardSettledAt: refund.cardSettledAt === null ? null : toDate(refund.cardSettledAt),
        attempts: refund.attempts,
        requestedAt: toDate(refund.requestedAt),
        settledAt: null,
      },
    });
    if (refund.lines.length > 0) {
      await tx.orderingRefundLine.createMany({
        data: refund.lines.map((l) => ({
          ...scope,
          refundId: refund.id,
          sellerOrderId: refund.sellerOrderId,
          orderLineId: l.orderLineId,
          quantity: l.quantity,
          lineQuantity: l.lineQuantity,
          unitsBefore: l.unitsBefore,
          grossAmount: l.gross,
          taxAmount: l.tax,
          taxRateBps: l.taxRateBps,
          taxInclusive: l.taxInclusive,
        })),
      });
    }
    return 'saved';
  }

  async markCardSettled(
    market: MarketContext,
    refund: Refund,
    stripeRefundId: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const noted = await this.prisma.tx(market).orderingRefund.updateMany({
      where: {
        marketId: market.marketId,
        id: refund.id,
        state: 'pending',
        cardSettledAt: null,
      },
      data: { stripeRefundId, cardSettledAt: toDate(at) },
    });
    return noted.count === 1;
  }

  async postponeCredit(
    market: MarketContext,
    refund: Refund,
    until: Temporal.Instant,
    alertAt: Temporal.Instant | null,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, id: refund.id, state: 'pending' };
    const data = { creditRetryAt: toDate(until), attempts: { increment: 1 } };
    if (alertAt !== null) {
      const first = await tx.orderingRefund.updateMany({
        where: { ...where, creditAlertedAt: null },
        data: { ...data, creditAlertedAt: toDate(alertAt) },
      });
      if (first.count === 1) return true;
    }
    await tx.orderingRefund.updateMany({ where, data });
    return false;
  }

  async markSucceeded(
    market: MarketContext,
    refund: Refund,
    stripeRefundId: string | null,
    creditNote: CreditNoteRecord,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const settled = await tx.orderingRefund.updateMany({
      where: { marketId: market.marketId, id: refund.id, state: 'pending' },
      data: { state: 'succeeded', stripeRefundId, settledAt: toDate(creditNote.issuedAt) },
    });
    if (settled.count === 0) return false;
    await tx.orderingCreditNote.create({
      data: {
        id: creditNote.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        refundId: refund.id,
        orderId: refund.orderId,
        sellerOrderId: refund.sellerOrderId,
        sellerId: refund.sellerId,
        currency: refund.currency,
        grossAmount: refund.gross,
        taxAmount: refund.tax,
        issuedAt: toDate(creditNote.issuedAt),
      },
    });
    return true;
  }

  async markFailed(
    market: MarketContext,
    refund: Refund,
    at: Temporal.Instant,
    stripeRefundId: string | null,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const settled = await tx.orderingRefund.updateMany({
      where: { marketId: market.marketId, id: refund.id, state: 'pending' },
      data: {
        state: 'failed',
        settledAt: toDate(at),
        ...(stripeRefundId === null ? {} : { stripeRefundId }),
      },
    });
    if (settled.count === 0) return false;
    await tx.orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: refund.sellerOrderId },
      // A failed refund gives its gross back, so the seller order is no longer refunded in full.
      data: {
        refundedAmount: { decrement: refund.gross },
        refundedInFull: false,
        ...(refund.credit === 0n ? {} : { refundedCreditAmount: { decrement: refund.credit } }),
      },
    });
    return true;
  }

  async countAttempt(
    market: MarketContext,
    refund: Refund,
    stripeRefundId: string | null,
  ): Promise<void> {
    await this.prisma.tx(market).orderingRefund.updateMany({
      where: { marketId: market.marketId, id: refund.id, state: 'pending' },
      data: {
        attempts: { increment: 1 },
        ...(stripeRefundId === null ? {} : { stripeRefundId }),
      },
    });
  }

  async findPending(
    market: MarketContext,
    window: {
      readonly after: Temporal.Instant;
      readonly before: Temporal.Instant;
      readonly now: Temporal.Instant;
    },
    limit: number,
  ): Promise<readonly PendingRefund[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        state: 'pending',
        requestedAt: { lt: toDate(window.before) },
        AND: [
          {
            OR: [
              { stripeRefundId: { not: null } },
              { requestedAt: { gt: toDate(window.after) } },
              // Only the credit is open: no Stripe key that could be forgotten.
              { cardSettledAt: { not: null } },
            ],
          },
          { OR: [{ creditRetryAt: null }, { creditRetryAt: { lte: toDate(window.now) } }] },
        ],
      },
      include: { lines: true, sellerOrder: { include: { order: true } } },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.flatMap((row) => {
      const { stripePaymentIntentId: intent, accountId } = row.sellerOrder.order;
      return intent === null
        ? []
        : [
            {
              refund: toRefund(row),
              paymentIntentId: intent,
              accountId: accountId as Id<'Account'>,
            },
          ];
    });
  }

  async findUnrecordedLedger(
    market: MarketContext,
    limit: number,
  ): Promise<readonly RefundForLedger[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        state: 'succeeded',
        ledgerRecordedAt: null,
        // A refund waits until the paid facts of its seller order are in the ledger.
        sellerOrder: { is: { ledgerState: { not: 'pending' } } },
      },
      include: { lines: true, sellerOrder: { include: { lines: true } } },
      orderBy: [{ ledgerAttempts: 'asc' }, { requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    const found: RefundForLedger[] = [];
    for (const row of rows) {
      const seller = row.sellerOrder;
      found.push({
        refund: toRefund(row),
        freeLines: new Set(
          seller.lines
            .filter((l) => ledgerLineAmount(l) === 0n)
            .map((l) => l.id as Id<'OrderLine'>),
        ),
        sellerOrderLedgerState: seller.ledgerState as LedgerState,
        platformDelivered: seller.deliveryQuoteId !== null,
        shippingCharge:
          seller.shippingTaxAmount === null || seller.shippingTaxInclusive === null
            ? null
            : // What the buyer paid for delivery: net of its discount (package T2), as refunds cap it.
              seller.shippingAmount -
              seller.shippingDiscountAmount +
              (seller.shippingTaxInclusive ? 0n : seller.shippingTaxAmount),
      });
    }
    return found;
  }

  async countLedgerFailure(market: MarketContext, refundId: Id<'Refund'>): Promise<number> {
    const tx = this.prisma.tx(market);
    const updated = await tx.orderingRefund.updateMany({
      where: { marketId: market.marketId, id: refundId, ledgerRecordedAt: null },
      data: { ledgerAttempts: { increment: 1 } },
    });
    if (updated.count === 0) return 0;
    // The increment holds the row's lock until the unit ends, so this reads our own count.
    const row = await tx.orderingRefund.findFirst({
      where: { marketId: market.marketId, id: refundId },
      select: { ledgerAttempts: true },
    });
    return row?.ledgerAttempts ?? 0;
  }

  async markLedgerRecorded(
    market: MarketContext,
    refundId: Id<'Refund'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const marked = await this.prisma.tx(market).orderingRefund.updateMany({
      where: {
        marketId: market.marketId,
        id: refundId,
        state: 'succeeded',
        ledgerRecordedAt: null,
      },
      data: { ledgerRecordedAt: toDate(at) },
    });
    return marked.count === 1;
  }
}
