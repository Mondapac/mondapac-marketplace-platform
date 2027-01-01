import { Logger } from '@nestjs/common';
import type { PlatformDiscountTax } from '../domain/discounts';
import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import { parseStoredParcel } from '../../shipping';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PaymentClaim,
  PaymentToFinish,
  OrderFilter,
  OrderSort,
  OrderPage,
  OrderRepository,
  SellerListStage,
  SellerOrderFilter,
  SellerOrderSort,
  SellerOrderPage,
  SellerOrderCancellation,
  SellerOrderRecord,
} from '../application/ports/order.repository';
import { buyerFirstOf } from '../domain/buyer-first';
import {
  attentionWhere,
  type DeliveryAttention,
  type DeliveryMethod,
} from '../domain/delivery-method';
import { ORDER_STAGES, type OrderStageCounts } from '../domain/fulfilment-stage';
import { orderStageWhere } from './fulfilment-stage-where';
import { readyDeadlineOf } from '../domain/acceptance';
import {
  formatSellerOrderReference,
  isOrderReferenceCode,
  type OrderReferenceCode,
} from '../domain/order-reference';
import { creditOf } from '../domain/order';
import type {
  CancelKind,
  CancelReason,
  CommissionTax,
  FreeDeliveryReason,
  Fulfilment,
  LedgerState,
  OrderLine,
  OrderState,
  OrderStatus,
  PaymentState,
  RejectReason,
  SellerOrder,
} from '../domain/order';
import type { OrderStatusCounts, SellerOrderCounts } from '../domain/order-views';
import {
  paidGoodsOf,
  paidGoodsRefundsOf,
  type DeliveredPaidGoods,
  type DeliveredPaidGoodsCursor,
} from '../domain/paid-goods';
import type { LossReasonCode } from '../domain/reason-codes';
import type { RefundReason } from '../domain/refund';

const logger = new Logger('OrderRepository');

/** The stored parcel; one that cannot be read is logged, and the Market's default is booked. */
function storedParcel(sellerOrderId: string, raw: unknown): ReturnType<typeof parseStoredParcel> {
  const parcel = parseStoredParcel(raw);
  if (parcel === null && raw !== null) {
    logger.error({ msg: 'ordering.delivery-parcel-unreadable', sellerOrderId });
  }
  return parcel;
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * How many batches deep `findReadyOverdue` reads the non-scheduled candidates: an order accepted
 * recently with long prep minutes is a candidate that is not due yet.
 */
const READY_OVERDUE_SCAN_FACTOR = 4;
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface OrderRow {
  readonly id: string;
  readonly marketId: string;
  readonly accountId: string;
  readonly status: string;
  readonly cancelReason: string | null;
  readonly paymentState: string;
  readonly currency: string;
  readonly totalAmount: bigint;
  readonly creditAmount: bigint;
  readonly reservationId: string;
  readonly stripeIdempotencyKey: string;
  readonly stripePaymentIntentId: string | null;
  readonly paymentExpiresAt: Date;
  readonly createdAt: Date;
  readonly confirmedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly version: number;
  readonly taxStrategyId: string | null;
  readonly platformRegistered: boolean | null;
  readonly platformRegistrationPeriodId: string | null;
  readonly platformDiscountTax: string | null;
  readonly commissionTaxRateBps: number | null;
  readonly commissionTaxMethod: string | null;
  readonly shipToCiphertext: string | null;
  readonly reference: string;
  readonly sellerOrders: readonly {
    readonly id: string;
    readonly sellerId: string;
    readonly position: number;
    readonly subtotalAmount: bigint;
    readonly shippingAmount: bigint;
    readonly discountAmount: bigint;
    readonly shippingDiscountAmount: bigint;
    readonly freeDeliveryReason: string | null;
    readonly shippingTaxRateBps: number | null;
    readonly shippingTaxAmount: bigint | null;
    readonly shippingTaxInclusive: boolean | null;
    readonly sellerRegistered: boolean | null;
    readonly registrationPeriodId: string | null;
    readonly totalAmount: bigint;
    readonly creditAmount: bigint;
    readonly fulfilment: string;
    readonly carrier: string | null;
    readonly trackingRef: string | null;
    readonly shippedAt: Date | null;
    readonly deliveredAt: Date | null;
    readonly inventoryRecordedAt: Date | null;
    readonly ledgerState: string;
    readonly deliveryMethod: string;
    readonly deliveryWindowStart: Date | null;
    readonly deliveryWindowEnd: Date | null;
    readonly acceptedAt: Date | null;
    readonly acceptBy: Date | null;
    readonly acceptTargetAt: Date | null;
    readonly readyDeadlineAt: Date | null;
    readonly collectDeadlineAt: Date | null;
    readonly readyAt: Date | null;
    readonly readyPrepMinutes: number | null;
    readonly cancelledAt: Date | null;
    readonly cancelKind: string | null;
    readonly rejectReason: string | null;
    readonly deliveryAttention: string | null;
    readonly deliveryQuoteId: string | null;
    readonly deliveryQuoteFleet: string | null;
    readonly deliveryQuoteAmount: bigint | null;
    readonly deliveryMarginAmount: bigint | null;
    readonly deliveryQuotedAt: Date | null;
    readonly deliveryQuoteExpiresAt: Date | null;
    readonly deliveryParcel: unknown;
    readonly buyerFirstOrder: boolean | null;
    readonly buyerFirstWithSeller: boolean | null;
  }[];
  readonly lines: readonly {
    readonly id: string;
    readonly sellerOrderId: string;
    readonly offerId: string;
    readonly variantId: string;
    readonly quantity: number;
    readonly unitAmount: bigint;
    readonly lineAmount: bigint;
    readonly discountAmount: bigint;
    readonly discountSellerShare: bigint;
    readonly discountPlatformShare: bigint;
    readonly taxInclusive: boolean;
    readonly reservationLineId: string;
    readonly commissionRateBps: number | null;
    readonly commissionRateReason: string;
    readonly commissionStandardRateBps?: number | null;
    readonly commissionCategoryDifferenceBps?: number | null;
    readonly exclusiveSeller: boolean;
    readonly taxRateBps: number | null;
    readonly taxAmount: bigint | null;
    readonly taxCategoryCode: string | null;
  }[];
}

const optionalInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

type SellerOrderRow = OrderRow['sellerOrders'][number];
type LineRow = OrderRow['lines'][number];

const toSellerOrder = (s: SellerOrderRow): SellerOrder => ({
  id: s.id as Id<'SellerOrder'>,
  sellerId: s.sellerId as Id<'Seller'>,
  position: s.position,
  subtotal: s.subtotalAmount,
  shipping: s.shippingAmount,
  discount: s.discountAmount,
  shippingDiscount: s.shippingDiscountAmount,
  freeDeliveryReason: s.freeDeliveryReason as FreeDeliveryReason | null,
  shippingTaxRateBps: s.shippingTaxRateBps,
  shippingTax: s.shippingTaxAmount,
  shippingTaxInclusive: s.shippingTaxInclusive,
  sellerRegistered: s.sellerRegistered,
  registrationPeriodId: s.registrationPeriodId as Id<'TaxRegistrationPeriod'> | null,
  total: s.totalAmount,
  // Absent when there is none, as on the order.
  ...(s.creditAmount === 0n ? {} : { credit: s.creditAmount }),
  fulfilment: s.fulfilment as Fulfilment,
  carrier: s.carrier,
  trackingRef: s.trackingRef,
  shippedAt: optionalInstant(s.shippedAt),
  deliveredAt: optionalInstant(s.deliveredAt),
  inventoryRecordedAt: optionalInstant(s.inventoryRecordedAt),
  ledgerState: s.ledgerState as LedgerState,
  deliveryMethod: s.deliveryMethod as DeliveryMethod,
  deliveryWindow:
    s.deliveryWindowStart === null || s.deliveryWindowEnd === null
      ? null
      : { start: toInstant(s.deliveryWindowStart), end: toInstant(s.deliveryWindowEnd) },
  acceptedAt: optionalInstant(s.acceptedAt),
  acceptBy: optionalInstant(s.acceptBy),
  acceptTargetAt: optionalInstant(s.acceptTargetAt),
  readyDeadlineAt: optionalInstant(s.readyDeadlineAt),
  collectDeadlineAt: optionalInstant(s.collectDeadlineAt),
  readyAt: optionalInstant(s.readyAt),
  readyPrepMinutes: s.readyPrepMinutes,
  cancelledAt: optionalInstant(s.cancelledAt),
  cancelKind: s.cancelKind as CancelKind | null,
  rejectReason: s.rejectReason as RejectReason | null,
  deliveryAttention: s.deliveryAttention as DeliveryAttention | null,
  deliveryQuote:
    s.deliveryQuoteId === null ||
    s.deliveryQuoteFleet === null ||
    s.deliveryQuoteAmount === null ||
    s.deliveryMarginAmount === null ||
    s.deliveryQuotedAt === null ||
    s.deliveryQuoteExpiresAt === null
      ? null
      : {
          quoteId: s.deliveryQuoteId,
          fleet: s.deliveryQuoteFleet,
          quoteAmount: s.deliveryQuoteAmount,
          marginAmount: s.deliveryMarginAmount,
          quotedAt: toInstant(s.deliveryQuotedAt),
          expiresAt: toInstant(s.deliveryQuoteExpiresAt),
          parcel: storedParcel(s.id, s.deliveryParcel),
        },
  // The CHECK holds both or neither.
  buyerFirst:
    s.buyerFirstOrder === null || s.buyerFirstWithSeller === null
      ? null
      : { order: s.buyerFirstOrder, withSeller: s.buyerFirstWithSeller },
});

const toLine = (l: LineRow, currency: string): OrderLine => ({
  id: l.id as Id<'OrderLine'>,
  sellerOrderId: l.sellerOrderId as Id<'SellerOrder'>,
  offerId: l.offerId as Id<'Offer'>,
  variantId: l.variantId as Id<'Variant'>,
  quantity: l.quantity,
  unitPrice: money(l.unitAmount, currency),
  lineAmount: l.lineAmount,
  discountAmount: l.discountAmount,
  discountSellerShare: l.discountSellerShare,
  discountPlatformShare: l.discountPlatformShare,
  taxInclusive: l.taxInclusive,
  reservationLineId: l.reservationLineId,
  commissionRateBps: l.commissionRateBps,
  commissionRateReason: l.commissionRateReason === 'exclusive' ? 'exclusive' : 'standard',
  // Absent unless the line was lowered (the domain field is optional).
  ...(l.commissionStandardRateBps == null
    ? {}
    : { commissionStandardRateBps: l.commissionStandardRateBps }),
  ...(l.commissionCategoryDifferenceBps == null
    ? {}
    : { commissionCategoryDifferenceBps: l.commissionCategoryDifferenceBps }),
  exclusiveSeller: l.exclusiveSeller,
  taxRateBps: l.taxRateBps,
  taxAmount: l.taxAmount,
  taxCategoryCode: l.taxCategoryCode,
});

const byOffer = (a: { offerId: string; variantId: string }, b: typeof a): number =>
  a.offerId.localeCompare(b.offerId) || a.variantId.localeCompare(b.variantId);

function toOrder(row: OrderRow): OrderState {
  const sellerOrders: SellerOrder[] = [...row.sellerOrders]
    .sort((a, b) => a.position - b.position)
    .map(toSellerOrder);
  const lines: OrderLine[] = [...row.lines].sort(byOffer).map((l) => toLine(l, row.currency));
  if (!isOrderReferenceCode(row.reference))
    throw new Error('A stored order reference is malformed');
  return {
    id: row.id as Id<'Order'>,
    reference: row.reference,
    marketId: row.marketId as MarketId,
    accountId: row.accountId as Id<'Account'>,
    status: row.status as OrderStatus,
    cancelReason: row.cancelReason as CancelReason | null,
    paymentState: row.paymentState as PaymentState,
    total: money(row.totalAmount, row.currency),
    ...(row.creditAmount === 0n ? {} : { credit: row.creditAmount }),
    reservationId: row.reservationId,
    stripeIdempotencyKey: row.stripeIdempotencyKey,
    stripePaymentIntentId: row.stripePaymentIntentId,
    paymentExpiresAt: toInstant(row.paymentExpiresAt),
    createdAt: toInstant(row.createdAt),
    confirmedAt: row.confirmedAt === null ? null : toInstant(row.confirmedAt),
    cancelledAt: row.cancelledAt === null ? null : toInstant(row.cancelledAt),
    version: row.version,
    taxStrategyId: row.taxStrategyId as Id<'TaxStrategy'> | null,
    platformRegistered: row.platformRegistered,
    platformRegistrationPeriodId:
      row.platformRegistrationPeriodId as Id<'TaxOwnRegistration'> | null,
    ...(row.platformDiscountTax === null
      ? {}
      : { platformDiscountTax: row.platformDiscountTax as PlatformDiscountTax }),
    ...withCommissionTax(row),
    shipToSealed: row.shipToCiphertext,
    sellerOrders,
    lines,
  };
}

const INCLUDE = { sellerOrders: true, lines: true } as const;

/**
 * What the list asks of ONE part: seller, fulfilment, method, attention, who cancelled, paid and
 * shipped times. All of it goes inside the stage's single `sellerOrders.some`; null when none of it
 * was asked.
 */
function partFilterOf(market: MarketContext, filter: OrderFilter): object | null {
  const range = (
    from: Temporal.Instant | null | undefined,
    to: Temporal.Instant | null | undefined,
  ) => ({
    ...(from == null ? {} : { gte: toDate(from) }),
    ...(to == null ? {} : { lt: toDate(to) }),
  });
  const conditions: object[] = [];
  if (filter.sellerId !== null) conditions.push({ sellerId: filter.sellerId });
  if (filter.fulfilment !== null) conditions.push({ fulfilment: filter.fulfilment });
  if (filter.deliveryMethod != null) conditions.push({ deliveryMethod: filter.deliveryMethod });
  if (filter.attention != null) conditions.push(attentionWhere(filter.attention));
  if (filter.cancelKind != null) conditions.push({ cancelKind: filter.cancelKind });
  if (filter.paidFrom != null || filter.paidTo != null) {
    conditions.push({ paidAt: { not: null, ...range(filter.paidFrom, filter.paidTo) } });
  }
  if (filter.shippedFrom != null || filter.shippedTo != null) {
    conditions.push({ shippedAt: range(filter.shippedFrom, filter.shippedTo) });
  }
  return conditions.length === 0 ? null : { marketId: market.marketId, AND: conditions };
}

/** The admin list's filter as a Market-scoped `where`; every field is optional. */
export const filterWhere = (market: MarketContext, filter: OrderFilter) => ({
  marketId: market.marketId,
  ...(filter.status === null ? {} : { status: filter.status }),
  ...(filter.paymentState === null ? {} : { paymentState: filter.paymentState }),
  ...(filter.accountId === undefined || filter.accountId === null
    ? {}
    : { accountId: filter.accountId }),
  ...(filter.reference === null
    ? {}
    : filter.reference.kind === 'id'
      ? {
          OR: [
            { id: filter.reference.id },
            { sellerOrders: { some: { id: filter.reference.id } } },
          ],
        }
      : {
          reference: filter.reference.code,
          ...(filter.reference.position === null
            ? {}
            : { sellerOrders: { some: { position: filter.reference.position } } }),
        }),
  // The stage and the part filters share one `sellerOrders.some` (see `orderStageWhere`); it sits in
  // an AND entry of its own, beside the reference's (which has its own `sellerOrders`/`OR`).
  AND: [
    ...(filter.stage == null && partFilterOf(market, filter) === null
      ? []
      : [orderStageWhere(filter.stage ?? null, partFilterOf(market, filter))]),
    ...(filter.parties === null
      ? []
      : [
          {
            OR: [
              { accountId: { in: [...filter.parties.accountIds] } },
              {
                sellerOrders: {
                  some: {
                    marketId: market.marketId,
                    sellerId: { in: [...filter.parties.sellerIds] },
                  },
                },
              },
            ],
          },
        ]),
  ],
  ...(filter.from === null && filter.to === null
    ? {}
    : {
        createdAt: {
          ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
          ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
        },
      }),
});

/** The order of an offset page; the queue keys read the derived columns, empty ones last. */
function orderByOf(sort: OrderSort) {
  const tie = { id: sort.direction };
  switch (sort.key) {
    case 'total':
      return [{ totalAmount: sort.direction }, tie];
    case 'accept-by':
      return [{ nextAcceptBy: { sort: sort.direction, nulls: 'last' as const } }, tie];
    case 'ready':
      return [{ oldestPickupReadyAt: { sort: sort.direction, nulls: 'last' as const } }, tie];
    default:
      return [{ createdAt: sort.direction }, tie];
  }
}

/** Rows older than the cursor: `(created_at, id) < (cursor)`. */
const afterCursor = (page: OrderPage) =>
  page.after === null
    ? {}
    : {
        OR: [
          { createdAt: { lt: toDate(page.after.createdAt) } },
          { createdAt: toDate(page.after.createdAt), id: { lt: page.after.id } },
        ],
      };

/** The seller orders' `paid_at`: the confirmation time of a confirmed order, else null. */
const paidAtOf = (order: Pick<OrderState, 'status' | 'confirmedAt'>): Date | null =>
  order.status === 'confirmed' && order.confirmedAt !== null ? toDate(order.confirmedAt) : null;

/**
 * {@link OrderRepository} on `ordering.orders`, `seller_orders` and `order_lines`, through the
 * Market-scoped client with `marketId` at the top level of every `where`.
 */
export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, order: OrderState): Promise<'inserted' | 'reference-taken'> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    // ON CONFLICT DO NOTHING keeps the unit usable when the reference is taken (a unique
    // violation would abort the transaction). The id and the idempotency key are fresh, so the
    // reference is the only key that can already exist; a caller that keeps getting
    // `reference-taken` gives up after a few draws.
    const created = await tx.orderingOrder.createMany({
      data: [
        {
          id: order.id,
          ...scope,
          reference: order.reference,
          accountId: order.accountId,
          status: order.status,
          cancelReason: order.cancelReason,
          paymentState: order.paymentState,
          currency: order.total.currency,
          totalAmount: order.total.amount,
          creditAmount: creditOf(order),
          reservationId: order.reservationId,
          stripeIdempotencyKey: order.stripeIdempotencyKey,
          stripePaymentIntentId: order.stripePaymentIntentId,
          paymentExpiresAt: toDate(order.paymentExpiresAt),
          createdAt: toDate(order.createdAt),
          confirmedAt: order.confirmedAt === null ? null : toDate(order.confirmedAt),
          cancelledAt: order.cancelledAt === null ? null : toDate(order.cancelledAt),
          version: order.version,
          taxStrategyId: order.taxStrategyId,
          platformRegistered: order.platformRegistered,
          platformRegistrationPeriodId: order.platformRegistrationPeriodId,
          platformDiscountTax: order.platformDiscountTax ?? null,
          commissionTaxRateBps: order.commissionTax?.rateBps ?? null,
          commissionTaxMethod: order.commissionTax?.method ?? null,
          shipToCiphertext: order.shipToSealed,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) return 'reference-taken';
    await tx.orderingSellerOrder.createMany({
      data: order.sellerOrders.map((s) => ({
        id: s.id,
        ...scope,
        orderId: order.id,
        sellerId: s.sellerId,
        position: s.position,
        subtotalAmount: s.subtotal,
        shippingAmount: s.shipping,
        discountAmount: s.discount,
        shippingDiscountAmount: s.shippingDiscount,
        freeDeliveryReason: s.freeDeliveryReason,
        shippingTaxRateBps: s.shippingTaxRateBps,
        shippingTaxAmount: s.shippingTax,
        shippingTaxInclusive: s.shippingTaxInclusive,
        sellerRegistered: s.sellerRegistered,
        registrationPeriodId: s.registrationPeriodId,
        totalAmount: s.total,
        creditAmount: s.credit ?? 0n,
        fulfilment: s.fulfilment,
        paidAt: paidAtOf(order),
        // Paid by this release: the automatic cancels apply (see `save`).
        autoCancelApplies: paidAtOf(order) !== null,
        acceptedAt: s.acceptedAt === null ? null : toDate(s.acceptedAt),
        acceptBy: s.acceptBy === null ? null : toDate(s.acceptBy),
        acceptTargetAt: s.acceptTargetAt === null ? null : toDate(s.acceptTargetAt),
        readyDeadlineAt: s.readyDeadlineAt === null ? null : toDate(s.readyDeadlineAt),
        ledgerState: s.ledgerState,
        deliveryMethod: s.deliveryMethod,
        deliveryWindowStart: s.deliveryWindow === null ? null : toDate(s.deliveryWindow.start),
        deliveryWindowEnd: s.deliveryWindow === null ? null : toDate(s.deliveryWindow.end),
        readyPrepMinutes: s.readyPrepMinutes,
        deliveryQuoteId: s.deliveryQuote?.quoteId ?? null,
        deliveryQuoteFleet: s.deliveryQuote?.fleet ?? null,
        deliveryQuoteAmount: s.deliveryQuote?.quoteAmount ?? null,
        deliveryMarginAmount: s.deliveryQuote?.marginAmount ?? null,
        deliveryQuotedAt: s.deliveryQuote === null ? null : toDate(s.deliveryQuote.quotedAt),
        deliveryQuoteExpiresAt: s.deliveryQuote === null ? null : toDate(s.deliveryQuote.expiresAt),
        ...(s.deliveryQuote === null || s.deliveryQuote.parcel === null
          ? {}
          : {
              deliveryParcel: {
                ...s.deliveryQuote.parcel,
                classes: [...s.deliveryQuote.parcel.classes],
              },
            }),
      })),
    });
    await tx.orderingOrderLine.createMany({
      data: order.lines.map((l) => ({
        id: l.id,
        ...scope,
        orderId: order.id,
        sellerOrderId: l.sellerOrderId,
        offerId: l.offerId,
        variantId: l.variantId,
        quantity: l.quantity,
        unitAmount: l.unitPrice.amount,
        lineAmount: l.lineAmount,
        discountAmount: l.discountAmount,
        discountSellerShare: l.discountSellerShare,
        discountPlatformShare: l.discountPlatformShare,
        taxInclusive: l.taxInclusive,
        reservationLineId: l.reservationLineId,
        commissionRateBps: l.commissionRateBps,
        commissionRateReason: l.commissionRateReason,
        commissionStandardRateBps: l.commissionStandardRateBps ?? null,
        commissionCategoryDifferenceBps: l.commissionCategoryDifferenceBps ?? null,
        exclusiveSeller: l.exclusiveSeller,
        taxRateBps: l.taxRateBps,
        taxAmount: l.taxAmount,
        taxCategoryCode: l.taxCategoryCode,
      })),
    });
    return 'inserted';
  }

  async findById(market: MarketContext, orderId: Id<'Order'>) {
    const row = await this.prisma.tx(market).orderingOrder.findFirst({
      where: { marketId: market.marketId, id: orderId },
      include: INCLUDE,
    });
    return row === null ? null : toOrder(row);
  }

  async findByIds(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    if (orderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: { marketId: market.marketId, id: { in: [...orderIds] } },
      include: INCLUDE,
    });
    return rows.map(toOrder);
  }

  async findOwn(market: MarketContext, orderId: Id<'Order'>, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).orderingOrder.findFirst({
      where: { marketId: market.marketId, id: orderId, accountId },
      include: INCLUDE,
    });
    return row === null ? null : toOrder(row);
  }

  async hasPaidOrder(market: MarketContext, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).orderingOrder.findFirst({
      where: { marketId: market.marketId, accountId, status: 'confirmed' },
      select: { id: true },
    });
    return row !== null;
  }

  async creditSpentSince(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    // The (market, account, created_at) index reads one account's day of orders.
    const sum = await this.prisma.tx(market).orderingOrder.aggregate({
      where: {
        marketId: market.marketId,
        accountId,
        createdAt: { gte: new Date(since.epochMilliseconds) },
        status: { not: 'cancelled' },
      },
      _sum: { creditAmount: true },
    });
    return sum._sum.creditAmount ?? 0n;
  }

  async findExpiredUnpaid(market: MarketContext, before: Temporal.Instant, limit: number) {
    // Few orders wait for payment at a time: the (market, status, created_at) index narrows them.
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'pending-payment',
        paymentState: 'none',
        paymentExpiresAt: { lt: new Date(before.epochMilliseconds) },
      },
      select: { id: true },
      orderBy: [{ paymentExpiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => row.id as Id<'Order'>);
  }

  async claimPayment(
    market: MarketContext,
    order: OrderState,
    at: Temporal.Instant,
  ): Promise<PaymentClaim> {
    await this.prisma.namedQuery(market, 'ordering.lock-account-payments', {
      accountId: order.accountId,
    });
    // READ COMMITTED: each read below sees what was committed before it. The claimed orders come
    // first: one that is no longer pending here was confirmed before the second read, which finds it.
    if (await this.hasClaimedUnit(market, order.accountId, order.lines, order.id)) {
      return { kind: 'wait' };
    }
    const paid = await this.findPaidTwin(market, order);
    if (paid !== null) return { kind: 'paid', by: paid };
    // Not a change of the order itself: its version stays.
    const claimed = await this.prisma.tx(market).orderingOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: order.id,
        status: 'pending-payment',
        paymentState: 'authorised',
      },
      data: { paymentClaimedAt: toDate(at) },
    });
    return { kind: claimed.count === 1 ? 'claimed' : 'wait' };
  }

  async hasClaimedUnit(
    market: MarketContext,
    accountId: Id<'Account'>,
    units: readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[],
    except?: Id<'Order'>,
  ): Promise<boolean> {
    const found = await this.prisma.tx(market).orderingOrder.findFirst({
      where: {
        marketId: market.marketId,
        accountId,
        status: 'pending-payment',
        ...(except === undefined ? {} : { id: { not: except } }),
        paymentClaimedAt: { not: null },
        lines: { some: { OR: units.map(({ offerId, variantId }) => ({ offerId, variantId })) } },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async queueForgottenPayments(
    market: MarketContext,
    placedBefore: Temporal.Instant,
    at: Temporal.Instant,
  ): Promise<void> {
    // The (market, status, created_at) index: few orders are pending.
    await this.prisma.tx(market).orderingOrder.updateMany({
      where: {
        marketId: market.marketId,
        status: 'pending-payment',
        createdAt: { lt: toDate(placedBefore) },
        stripePaymentIntentId: { not: null },
        creditFinishAt: null,
      },
      data: { creditFinishAt: toDate(at) },
    });
  }

  async schedulePaymentFinish(market: MarketContext, orderId: Id<'Order'>, at: Temporal.Instant) {
    await this.prisma.tx(market).orderingOrder.updateMany({
      where: { marketId: market.marketId, id: orderId },
      data: { creditFinishAt: toDate(at), creditFinishAttempts: 0 },
    });
  }

  async findPaymentsToFinish(market: MarketContext, now: Temporal.Instant, limit: number) {
    // The partial index (market, credit_finish_at, id) of the orders that wait.
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'pending-payment',
        paymentState: 'authorised',
        creditFinishAt: { lte: toDate(now) },
      },
      select: { id: true, creditFinishAttempts: true },
      orderBy: [{ creditFinishAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.id as Id<'Order'>,
      attempts: row.creditFinishAttempts,
    }));
  }

  async findPaymentsToConfirm(market: MarketContext, now: Temporal.Instant, limit: number) {
    // The same partial index.
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'pending-payment',
        paymentState: 'none',
        stripePaymentIntentId: { not: null },
        creditFinishAt: { lte: toDate(now) },
      },
      select: { id: true, creditFinishAttempts: true, stripePaymentIntentId: true },
      orderBy: [{ creditFinishAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.id as Id<'Order'>,
      attempts: row.creditFinishAttempts,
      paymentIntentId: row.stripePaymentIntentId!,
    }));
  }

  async claimPaymentFinish(
    market: MarketContext,
    { orderId, attempts }: PaymentToFinish,
    next: Temporal.Instant,
    paymentState: 'authorised' | 'none',
  ): Promise<boolean> {
    // Not a change of the order itself: its version stays, so a payment event under way still saves.
    const claimed = await this.prisma.tx(market).orderingOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: orderId,
        status: 'pending-payment',
        paymentState,
        creditFinishAttempts: attempts,
      },
      data: { creditFinishAt: toDate(next), creditFinishAttempts: attempts + 1 },
    });
    return claimed.count === 1;
  }

  async findPending(market: MarketContext, accountId: Id<'Account'>) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: { marketId: market.marketId, accountId, status: 'pending-payment' },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map(toOrder);
  }

  async findConfirmedSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ) {
    // The (market, account, created_at) index; a cart's oldest line bounds the range.
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        status: 'confirmed',
        createdAt: { gte: new Date(since.epochMilliseconds) },
      },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map(toOrder);
  }

  async findPaidTwin(market: MarketContext, order: OrderState) {
    // An index of the account's orders or of the recently confirmed ones, then the lines by order.
    const row = await this.prisma.tx(market).orderingOrder.findFirst({
      where: {
        marketId: market.marketId,
        accountId: order.accountId,
        status: 'confirmed',
        id: { not: order.id },
        confirmedAt: { gt: toDate(order.createdAt) },
        lines: {
          some: { OR: order.lines.map(({ offerId, variantId }) => ({ offerId, variantId })) },
        },
      },
      include: INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    return row === null ? null : toOrder(row);
  }

  async sellerTotalsOf(market: MarketContext, accountId: Id<'Account'>) {
    const tx = this.prisma.tx(market);
    // The account's confirmed orders (index market, account, created_at), then their seller orders
    // and the succeeded refunds of those through the (market, order, seller) key.
    const orders = await tx.orderingOrder.findMany({
      where: { marketId: market.marketId, accountId, status: 'confirmed' },
      select: { id: true, confirmedAt: true, currency: true },
    });
    if (orders.length === 0) return [];
    const orderIds = orders.map((order) => order.id);
    const [sellerOrders, refunds] = await Promise.all([
      tx.orderingSellerOrder.findMany({
        where: { marketId: market.marketId, orderId: { in: orderIds } },
        select: { sellerId: true, orderId: true, totalAmount: true },
      }),
      tx.orderingRefund.groupBy({
        by: ['sellerId'],
        where: {
          marketId: market.marketId,
          state: 'succeeded',
          sellerOrder: { orderId: { in: orderIds } },
        },
        _sum: { grossAmount: true },
      }),
    ]);
    const orderOf = new Map(orders.map((order) => [order.id, order]));
    const refunded = new Map(refunds.map((row) => [row.sellerId, row._sum.grossAmount ?? 0n]));
    const bySeller = new Map<
      string,
      { count: number; first: Date; last: Date; gross: bigint; currency: string }
    >();
    for (const row of sellerOrders) {
      const order = orderOf.get(row.orderId);
      if (order === undefined || order.confirmedAt === null) continue;
      const at = order.confirmedAt;
      const seen = bySeller.get(row.sellerId);
      if (seen === undefined) {
        bySeller.set(row.sellerId, {
          count: 1,
          first: at,
          last: at,
          gross: row.totalAmount,
          currency: order.currency,
        });
        continue;
      }
      seen.count += 1;
      seen.gross += row.totalAmount;
      if (at < seen.first) seen.first = at;
      if (at >= seen.last) {
        seen.last = at;
        seen.currency = order.currency;
      }
    }
    const instant = (value: Date) => Temporal.Instant.fromEpochMilliseconds(value.getTime());
    return [...bySeller.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([sellerId, totals]) => ({
        sellerId: sellerId as Id<'Seller'>,
        orderCount: totals.count,
        firstConfirmedAt: instant(totals.first),
        lastConfirmedAt: instant(totals.last),
        grossMinor: totals.gross,
        refundedMinor: refunded.get(sellerId) ?? 0n,
        currency: totals.currency,
      }));
  }

  async recentPurchasesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
    limit: number,
  ) {
    // The account's orders (index market, account, created_at), then the children by order.
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        status: 'confirmed',
        confirmedAt: { gte: new Date(since.epochMilliseconds) },
      },
      orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        confirmedAt: true,
        lines: { select: { offerId: true } },
        sellerOrders: { select: { deliveryQuoteId: true } },
      },
    });
    return rows.flatMap((row) =>
      row.confirmedAt === null
        ? []
        : [
            {
              confirmedAt: Temporal.Instant.fromEpochMilliseconds(row.confirmedAt.getTime()),
              offerIds: row.lines.map((line) => line.offerId as Id<'Offer'>),
              deliveryQuoteIds: row.sellerOrders.flatMap(({ deliveryQuoteId }) =>
                deliveryQuoteId === null ? [] : [deliveryQuoteId],
              ),
            },
          ],
    );
  }

  async totalsOf(market: MarketContext, accountId: Id<'Account'>) {
    const tx = this.prisma.tx(market);
    const confirmed = { marketId: market.marketId, accountId, status: 'confirmed' } as const;
    // The account's own orders first (index market, account, created_at), then the refunds of
    // their seller orders through the (market, order, seller) and (market, seller order) keys: the
    // refunds are never scanned by state across the Market.
    const own = await tx.orderingOrder.findMany({
      where: { marketId: market.marketId, accountId },
      select: { id: true },
    });
    const [aggregate, latest, refunds] = await Promise.all([
      tx.orderingOrder.aggregate({
        where: confirmed,
        _count: { _all: true },
        _min: { confirmedAt: true },
        _max: { confirmedAt: true },
        _sum: { totalAmount: true },
      }),
      tx.orderingOrder.findFirst({
        where: confirmed,
        orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
        select: { currency: true },
      }),
      own.length === 0
        ? Promise.resolve({ _count: { _all: 0 }, _sum: { grossAmount: null } })
        : tx.orderingRefund.aggregate({
            where: {
              marketId: market.marketId,
              state: 'succeeded',
              sellerOrder: { orderId: { in: own.map((order) => order.id) } },
            },
            _count: { _all: true },
            _sum: { grossAmount: true },
          }),
    ]);
    const instant = (value: Date | null) =>
      value === null ? null : Temporal.Instant.fromEpochMilliseconds(value.getTime());
    // One Market has one currency, so the sum is in the currency of the latest order.
    return {
      orderCount: aggregate._count._all,
      firstConfirmedAt: instant(aggregate._min.confirmedAt),
      lastConfirmedAt: instant(aggregate._max.confirmedAt),
      spentMinor: aggregate._count._all === 0 ? null : (aggregate._sum.totalAmount ?? 0n),
      currency: latest?.currency ?? null,
      refundCount: refunds._count._all,
      refundedMinor: refunds._sum.grossAmount ?? 0n,
    };
  }

  async accountsWithConfirmedOrders(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        status: 'confirmed',
        ...(after === null ? {} : { accountId: { gt: after } }),
      },
      distinct: ['accountId'],
      orderBy: { accountId: 'asc' },
      select: { accountId: true },
      take: limit,
    });
    return rows.map((row) => row.accountId as Id<'Account'>);
  }

  async countOpenOf(market: MarketContext, accountId: Id<'Account'>) {
    const tx = this.prisma.tx(market);
    const [openOrders, pendingRefunds] = await Promise.all([
      tx.orderingOrder.count({
        where: {
          marketId: market.marketId,
          accountId,
          OR: [
            { status: 'pending-payment' },
            {
              status: 'confirmed',
              sellerOrders: { some: { fulfilment: { not: 'delivered' } } },
            },
          ],
        },
      }),
      tx.orderingRefund.count({
        where: {
          marketId: market.marketId,
          state: 'pending',
          sellerOrder: { order: { accountId } },
        },
      }),
    ]);
    return { openOrders, pendingRefunds };
  }

  async countOwnTabs(market: MarketContext, accountId: Id<'Account'>) {
    const tx = this.prisma.tx(market);
    // Paid: the orders the buyer's list shows (a never-paid order has no confirmation time).
    const paid = {
      marketId: market.marketId,
      accountId,
      confirmedAt: { not: null },
      status: { in: ['confirmed', 'cancelled'] as ('confirmed' | 'cancelled')[] },
    };
    const [all, cancelled, delivered] = await Promise.all([
      tx.orderingOrder.count({ where: paid }),
      tx.orderingOrder.count({
        where: {
          ...paid,
          OR: [
            { status: 'cancelled' },
            { status: 'confirmed', sellerOrders: { some: {}, none: { cancelledAt: null } } },
          ],
        },
      }),
      tx.orderingOrder.count({
        where: {
          ...paid,
          status: 'confirmed',
          sellerOrders: { some: {}, none: { fulfilment: { not: 'delivered' } } },
        },
      }),
    ]);
    return { all, inProgress: Math.max(0, all - cancelled - delivered), delivered, cancelled };
  }

  async listOwn(market: MarketContext, accountId: Id<'Account'>, page: OrderPage) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: { marketId: market.marketId, accountId, ...afterCursor(page) },
      include: INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
    });
    return rows.map(toOrder);
  }

  async listAll(market: MarketContext, filter: OrderFilter, page: OrderPage) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      // Each clause is its own `AND` entry: both use a top-level `OR` (reference, cursor), and a spread
      // would let the cursor's replace the filter's.
      where: { marketId: market.marketId, AND: [filterWhere(market, filter), afterCursor(page)] },
      include: INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
    });
    return rows.map(toOrder);
  }

  async pageAll(
    market: MarketContext,
    filter: OrderFilter,
    sort: OrderSort,
    offset: number,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: filterWhere(market, filter),
      include: INCLUDE,
      orderBy: orderByOf(sort),
      skip: offset,
      take: limit,
    });
    return rows.map(toOrder);
  }

  countMatching(market: MarketContext, filter: OrderFilter) {
    return this.prisma.tx(market).orderingOrder.count({ where: filterWhere(market, filter) });
  }

  async countAll(market: MarketContext): Promise<OrderStatusCounts> {
    const groups = await this.prisma.tx(market).orderingOrder.groupBy({
      by: ['status'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    const count = (status: OrderStatus) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    return {
      pendingPayment: count('pending-payment'),
      confirmed: count('confirmed'),
      cancelled: count('cancelled'),
    };
  }

  async countStages(market: MarketContext): Promise<OrderStageCounts> {
    const tx = this.prisma.tx(market);
    const count = (where: object) =>
      tx.orderingOrder.count({ where: { marketId: market.marketId, ...where } });
    const [all, ...stages] = await Promise.all([
      count({}),
      ...ORDER_STAGES.map((stage) => count(orderStageWhere(stage, null))),
    ]);
    return {
      all,
      ...Object.fromEntries(ORDER_STAGES.map((stage, i) => [stage, stages[i]!])),
    } as OrderStageCounts;
  }

  async partFactsOf(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    const rows =
      orderIds.length === 0
        ? []
        : await this.prisma.tx(market).orderingSellerOrder.findMany({
            where: { marketId: market.marketId, orderId: { in: [...orderIds] } },
            select: {
              id: true,
              fulfilment: true,
              cancelledAt: true,
              refundedInFull: true,
              autoCancelApplies: true,
              fallbackOverCapAt: true,
            },
          });
    return new Map(
      rows.map((row) => [
        row.id as Id<'SellerOrder'>,
        {
          refundedInFull: row.refundedInFull,
          autoCancelApplies: row.autoCancelApplies,
          costOverCap:
            row.fallbackOverCapAt !== null &&
            row.fulfilment !== 'delivered' &&
            row.cancelledAt === null &&
            !row.refundedInFull,
        },
      ]),
    );
  }

  async save(market: MarketContext, order: OrderState): Promise<'saved' | 'stale'> {
    const updated = await this.prisma.tx(market).orderingOrder.updateMany({
      where: { marketId: market.marketId, id: order.id, version: order.version },
      data: {
        status: order.status,
        cancelReason: order.cancelReason,
        paymentState: order.paymentState,
        stripePaymentIntentId: order.stripePaymentIntentId,
        confirmedAt: order.confirmedAt === null ? null : toDate(order.confirmedAt),
        cancelledAt: order.cancelledAt === null ? null : toDate(order.cancelledAt),
        version: order.version + 1,
        // Settled: the worker has nothing to look at any more.
        ...(order.status === 'pending-payment'
          ? {}
          : { creditFinishAt: null, creditFinishAttempts: 0 }),
      },
    });
    if (updated.count === 0) return 'stale';
    const paidAt = paidAtOf(order);
    if (paidAt !== null) {
      // The payment time on the seller orders (admin Shipments and Invoices lists), in the unit
      // that confirms the order, with each seller order's acceptance (accepted at payment, or its
      // deadline); written once, so later saves match no row. Paid now, so the platform's automatic
      // cancels apply to it, unlike seller orders paid before they existed (`auto_cancel_applies`).
      for (const seller of order.sellerOrders) {
        await this.prisma.tx(market).orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, orderId: order.id, id: seller.id, paidAt: null },
          data: {
            paidAt,
            autoCancelApplies: true,
            acceptedAt: seller.acceptedAt === null ? null : toDate(seller.acceptedAt),
            acceptBy: seller.acceptBy === null ? null : toDate(seller.acceptBy),
            acceptTargetAt: seller.acceptTargetAt === null ? null : toDate(seller.acceptTargetAt),
            readyDeadlineAt:
              seller.readyDeadlineAt === null ? null : toDate(seller.readyDeadlineAt),
          },
        });
      }
    }
    return 'saved';
  }

  async claimBuyerFirst(market: MarketContext, order: OrderState): Promise<OrderState> {
    if (order.status !== 'confirmed' || order.confirmedAt === null) return order;
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const buyer = { ...scope, accountId: order.accountId };
    // The buyer's earliest paid order, this one included (saved as confirmed in this unit). Not
    // simply this order: one paid by the previous release after the backfill has no claim yet, and
    // it, not this one, is the buyer's first. Payment time, then order id, as the backfill.
    const earliest = await tx.orderingOrder.findFirst({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: order.accountId,
        status: 'confirmed',
      },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, confirmedAt: true },
    });
    const first =
      earliest?.confirmedAt == null
        ? { id: order.id, confirmedAt: toDate(order.confirmedAt) }
        : { id: earliest.id, confirmedAt: earliest.confirmedAt };
    // INSERT ... ON CONFLICT DO NOTHING: a concurrent first payment of the buyer waits here for the
    // other unit and then finds its row; the row read back names the winner.
    await tx.orderingBuyerFirstOrder.createMany({
      data: [{ ...buyer, orderId: first.id, firstOrderAt: first.confirmedAt }],
      skipDuplicates: true,
    });
    const claim = await tx.orderingBuyerFirstOrder.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, accountId: order.accountId },
      select: { orderId: true },
    });
    const firstWithSeller = new Map<Id<'Seller'>, Id<'Order'>>();
    const sellers = [...order.sellerOrders].sort((a, b) => a.sellerId.localeCompare(b.sellerId));
    // The buyer's earliest paid seller order of every seller of the order, in ONE statement driven
    // from the buyer's confirmed orders (orders_market_id_account_id_confirmed_idx) into
    // seller_orders: DISTINCT ON (seller_id) by payment time, then order id (data design 3.16).
    // A named statement, because it must run in this read-write unit and see its confirmation.
    const earliestWith = new Map(
      (
        await this.prisma.namedQuery(market, 'ordering.buyer-first-with-sellers', {
          accountId: order.accountId,
          sellerIds: sellers.map((sellerOrder) => sellerOrder.sellerId),
        })
      ).map((row) => [row.sellerId, row] as const),
    );
    // The claims one seller at a time in seller id order, after the buyer's claim: every unit takes
    // the claim keys in one order, so two of them never wait on each other in a cycle.
    for (const sellerOrder of sellers) {
      const found = earliestWith.get(sellerOrder.sellerId);
      const firstWith =
        found === undefined
          ? {
              sellerOrderId: sellerOrder.id,
              orderId: order.id,
              firstOrderAt: toDate(order.confirmedAt),
            }
          : {
              sellerOrderId: found.sellerOrderId,
              orderId: found.orderId,
              firstOrderAt: found.confirmedAt,
            };
      await tx.orderingBuyerFirstSellerOrder.createMany({
        data: [{ ...buyer, sellerId: sellerOrder.sellerId, ...firstWith }],
        skipDuplicates: true,
      });
      const claimWith = await tx.orderingBuyerFirstSellerOrder.findFirst({
        where: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: order.accountId,
          sellerId: sellerOrder.sellerId,
        },
        select: { orderId: true },
      });
      if (claimWith !== null) {
        firstWithSeller.set(sellerOrder.sellerId, claimWith.orderId as Id<'Order'>);
      }
    }
    if (claim === null) return order;
    const flags = buyerFirstOf(order, {
      firstOrderId: claim.orderId as Id<'Order'>,
      firstWithSeller,
    });
    for (const sellerOrder of sellers) {
      const flag = flags.get(sellerOrder.id) ?? null;
      if (flag === null) continue;
      // Written once: a seller order whose flags are known keeps them.
      await tx.orderingSellerOrder.updateMany({
        where: {
          marketId: market.marketId,
          id: sellerOrder.id,
          paidAt: { not: null },
          buyerFirstOrder: null,
        },
        data: { buyerFirstOrder: flag.order, buyerFirstWithSeller: flag.withSeller },
      });
    }
    const stored = await tx.orderingSellerOrder.findMany({
      where: { marketId: market.marketId, orderId: order.id },
      select: { id: true, buyerFirstOrder: true, buyerFirstWithSeller: true },
    });
    const storedOf = new Map(stored.map((row) => [row.id, row] as const));
    return {
      ...order,
      sellerOrders: order.sellerOrders.map((sellerOrder) => {
        const row = storedOf.get(sellerOrder.id);
        return {
          ...sellerOrder,
          buyerFirst:
            row?.buyerFirstOrder == null || row.buyerFirstWithSeller == null
              ? null
              : { order: row.buyerFirstOrder, withSeller: row.buyerFirstWithSeller },
        };
      }),
    };
  }

  async listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    page: SellerOrderPage,
  ) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      // Each clause is its own `AND` entry: both use a top-level `OR` (reference, cursor).
      where: {
        marketId: market.marketId,
        AND: [sellerWhere(market, sellerId, filter), sellerCursor(page)],
      },
      include: SELLER_INCLUDE,
      orderBy: [{ order: { confirmedAt: 'desc' } }, { id: 'desc' }],
      take: page.limit,
    });
    return rows.map(toRecord);
  }

  async pageForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    sort: SellerOrderSort,
    offset: number,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: sellerWhere(market, sellerId, filter),
      include: SELLER_INCLUDE,
      orderBy:
        sort.key === 'total'
          ? [{ totalAmount: sort.direction }, { id: sort.direction }]
          : [{ order: { confirmedAt: sort.direction } }, { id: sort.direction }],
      skip: offset,
      take: limit,
    });
    return rows.map(toRecord);
  }

  countMatchingForSeller(market: MarketContext, sellerId: Id<'Seller'>, filter: SellerOrderFilter) {
    return this.prisma
      .tx(market)
      .orderingSellerOrder.count({ where: sellerWhere(market, sellerId, filter) });
  }

  async countForSeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerOrderCounts> {
    // A cancelled seller order keeps fulfilment to-ship (CHECK seller_orders_cancelled_check) and is
    // marked by cancelled_at: count it apart so To ship counts only what is left to pack.
    const groups = await this.prisma.tx(market).orderingSellerOrder.groupBy({
      by: ['fulfilment', 'cancelledAt'],
      where: { marketId: market.marketId, sellerId, order: { status: 'confirmed' } },
      _count: { _all: true },
    });
    const count = (fulfilment: Fulfilment, cancelled: boolean) =>
      groups
        .filter((g) => g.fulfilment === fulfilment && (g.cancelledAt !== null) === cancelled)
        .reduce((sum, g) => sum + g._count._all, 0);
    // Grouping on accepted_at or ready_at would split by instant: the open stages of To ship are
    // counted on their own (preparing is what is left of To ship).
    const openStage = (stage: 'awaiting-acceptance' | 'ready') =>
      this.prisma.tx(market).orderingSellerOrder.count({
        where: {
          marketId: market.marketId,
          sellerId,
          fulfilment: 'to-ship',
          cancelledAt: null,
          ...stageWhere(stage),
          order: { status: 'confirmed' },
        },
      });
    const awaitingAcceptance = await openStage('awaiting-acceptance');
    const ready = await openStage('ready');
    const toShip = count('to-ship', false);
    return {
      toShip,
      awaitingAcceptance,
      preparing: Math.max(0, toShip - awaitingAcceptance - ready),
      ready,
      cancelled: count('to-ship', true),
      shipped: count('shipped', false),
      delivered: count('delivered', false),
    };
  }

  async findForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ) {
    const row = await this.prisma.tx(market).orderingSellerOrder.findFirst({
      where: {
        marketId: market.marketId,
        id: sellerOrderId,
        sellerId,
        order: { status: 'confirmed' },
      },
      include: SELLER_INCLUDE,
    });
    return row === null ? null : toRecord(row);
  }

  async customerAccountsForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ) {
    const accounts = new Map<Id<'SellerOrder'>, Id<'Account'>>();
    if (sellerOrderIds.length === 0) return accounts;
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...sellerOrderIds] },
        sellerId,
        order: { status: 'confirmed' },
      },
      select: { id: true, order: { select: { accountId: true } } },
    });
    for (const row of rows) {
      accounts.set(row.id as Id<'SellerOrder'>, row.order.accountId as Id<'Account'>);
    }
    return accounts;
  }

  async deliveredSellerOrdersOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    query: {
      readonly deliveredSince: Temporal.Instant;
      readonly sellerOrderId: Id<'SellerOrder'> | null;
      readonly limit: number;
    },
  ) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        fulfilment: 'delivered',
        deliveredAt: { gte: toDate(query.deliveredSince) },
        ...(query.sellerOrderId === null ? {} : { id: query.sellerOrderId }),
        order: { accountId, status: 'confirmed' },
      },
      select: {
        id: true,
        sellerId: true,
        deliveredAt: true,
        paidAt: true,
        deliveryMethod: true,
        lines: {
          select: {
            offerId: true,
            // Any unit of the line given back by a refund that has not failed (reviews v2 PR 1b).
            refundLines: {
              where: { refund: { state: { not: 'failed' } } },
              select: { refundId: true },
              take: 1,
            },
          },
        },
      },
      orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.flatMap((row) =>
      row.deliveredAt === null
        ? []
        : [
            {
              sellerOrderId: row.id as Id<'SellerOrder'>,
              sellerId: row.sellerId as Id<'Seller'>,
              deliveredAt: Temporal.Instant.fromEpochMilliseconds(row.deliveredAt.getTime()),
              paidAt:
                row.paidAt === null
                  ? null
                  : Temporal.Instant.fromEpochMilliseconds(row.paidAt.getTime()),
              offerIds: [...new Set(row.lines.map((line) => line.offerId as Id<'Offer'>))],
              pickup: row.deliveryMethod === 'pickup',
              refundedOfferIds: [
                ...new Set(
                  row.lines
                    .filter((line) => line.refundLines.length > 0)
                    .map((line) => line.offerId as Id<'Offer'>),
                ),
              ],
            },
          ],
    );
  }

  async deliveredPaidGoods(
    market: MarketContext,
    query: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: DeliveredPaidGoodsCursor | null;
      readonly limit: number;
    },
  ): Promise<readonly DeliveredPaidGoods[]> {
    const { after } = query;
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        fulfilment: 'delivered',
        deliveredAt: { gte: toDate(after?.deliveredAt ?? query.from), lt: toDate(query.to) },
        order: { status: 'confirmed' },
        ...(after === null
          ? {}
          : {
              OR: [
                { deliveredAt: { gt: toDate(after.deliveredAt) } },
                { deliveredAt: toDate(after.deliveredAt), id: { gt: after.sellerOrderId } },
              ],
            }),
      },
      select: {
        id: true,
        orderId: true,
        deliveredAt: true,
        order: { select: { accountId: true, currency: true } },
        lines: {
          select: { lineAmount: true, discountAmount: true, taxInclusive: true, taxAmount: true },
        },
        refunds: {
          where: { state: 'succeeded' },
          select: {
            grossAmount: true,
            shippingGrossAmount: true,
            reason: true,
            lossReasonCode: true,
            requestedAt: true,
          },
          orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ deliveredAt: 'asc' }, { id: 'asc' }],
      take: query.limit,
    });
    return rows.flatMap((row) =>
      row.deliveredAt === null
        ? []
        : [
            {
              orderId: row.orderId as Id<'Order'>,
              sellerOrderId: row.id as Id<'SellerOrder'>,
              customerAccountId: row.order.accountId as Id<'Account'>,
              deliveredAt: Temporal.Instant.fromEpochMilliseconds(row.deliveredAt.getTime()),
              currency: row.order.currency,
              paidGoods: paidGoodsOf(row.lines),
              refunds: paidGoodsRefundsOf(
                row.refunds.map((refund) => ({
                  state: 'succeeded' as const,
                  gross: refund.grossAmount,
                  shipping: { gross: refund.shippingGrossAmount },
                  reason: refund.reason as RefundReason,
                  lossReasonCode: refund.lossReasonCode as LossReasonCode | null,
                  requestedAt: Temporal.Instant.fromEpochMilliseconds(refund.requestedAt.getTime()),
                })),
              ),
            },
          ],
    );
  }

  async openOrdersOfSeller(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        paidAt: { not: null },
        fulfilment: 'to-ship',
        cancelledAt: null,
        refundedInFull: false,
      },
      select: {
        position: true,
        deliveryMethod: true,
        deliveryWindowStart: true,
        deliveryWindowEnd: true,
        paidAt: true,
        acceptBy: true,
        acceptedAt: true,
        readyAt: true,
        readyPrepMinutes: true,
        readyDeadlineAt: true,
        collectDeadlineAt: true,
        order: { select: { reference: true } },
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    const at = (date: Date | null) => (date === null ? null : toInstant(date));
    return rows.map((row) => ({
      reference: formatSellerOrderReference(
        row.order.reference as OrderReferenceCode,
        row.position,
      ),
      deliveryMethod: row.deliveryMethod as DeliveryMethod,
      deliveryWindow:
        row.deliveryWindowStart === null || row.deliveryWindowEnd === null
          ? null
          : { start: toInstant(row.deliveryWindowStart), end: toInstant(row.deliveryWindowEnd) },
      paidAt: toInstant(row.paidAt!),
      acceptBy: at(row.acceptBy),
      acceptedAt: at(row.acceptedAt),
      readyAt: at(row.readyAt),
      readyPrepMinutes: row.readyPrepMinutes,
      readyDeadlineAt: at(row.readyDeadlineAt),
      collectDeadlineAt: at(row.collectDeadlineAt),
    }));
  }

  countPlacedIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number> {
    const placed = spans.map(({ from, to }) => ({
      createdAt: { gte: toDate(from), lt: toDate(to) },
    }));
    return this.prisma.tx(market).orderingSellerOrder.count({
      where: {
        marketId: market.marketId,
        sellerId,
        order: { is: { status: 'confirmed', OR: placed } },
      },
    });
  }

  async firstPaidAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>> {
    const rows = await this.prisma.tx(market).orderingSellerOrder.groupBy({
      by: ['sellerId'],
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        paidAt: { not: null },
        cancelledAt: null,
      },
      _min: { paidAt: true },
    });
    return new Map(rows.map((row) => [row.sellerId, toInstant(row._min.paidAt!)]));
  }

  countOrdersPlacedIn(
    market: MarketContext,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number> {
    const placed = spans.map(({ from, to }) => ({
      createdAt: { gte: toDate(from), lt: toDate(to) },
    }));
    return this.prisma.tx(market).orderingOrder.count({
      where: { marketId: market.marketId, status: 'confirmed', OR: placed },
    });
  }

  async sellerHealthRows(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ) {
    const tx = this.prisma.tx(market);
    const paid = await tx.orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        order: { status: 'confirmed', confirmedAt: { gte: toDate(from), lt: toDate(to) } },
      },
      select: { order: { select: { confirmedAt: true } } },
      take: limit + 1,
    });
    const ready = await tx.orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        readyAt: { gte: toDate(from), lt: toDate(to) },
        order: { status: 'confirmed' },
      },
      select: {
        readyAt: true,
        deliveryMethod: true,
        deliveryWindowStart: true,
        deliveryWindowEnd: true,
        readyPrepMinutes: true,
        acceptedAt: true,
      },
      take: limit + 1,
    });
    const span = { gte: toDate(from), lt: toDate(to) };
    const answered = await tx.orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        acceptTargetAt: { not: null },
        OR: [{ acceptedAt: span }, { cancelKind: 'expired', cancelledAt: span }],
      },
      select: { acceptedAt: true, cancelledAt: true, acceptTargetAt: true },
      take: limit + 1,
    });
    // A cut-off count would be a wrong score, so a seller past the limit fails the read instead.
    if (paid.length > limit || ready.length > limit || answered.length > limit) {
      throw new RangeError('ordering.seller-health: too many seller orders in the span');
    }
    return {
      paidAt: paid.flatMap((row) =>
        row.order.confirmedAt === null ? [] : [toInstant(row.order.confirmedAt)],
      ),
      // A ready row is always accepted (CHECK seller_orders_ready_accepted_check).
      ready: ready.flatMap((row) =>
        row.readyAt === null || row.acceptedAt === null
          ? []
          : [
              {
                readyAt: toInstant(row.readyAt),
                acceptedAt: toInstant(row.acceptedAt),
                deliveryMethod: row.deliveryMethod as DeliveryMethod,
                deliveryWindow:
                  row.deliveryWindowStart === null || row.deliveryWindowEnd === null
                    ? null
                    : {
                        start: toInstant(row.deliveryWindowStart),
                        end: toInstant(row.deliveryWindowEnd),
                      },
                readyPrepMinutes: row.readyPrepMinutes,
              },
            ],
      ),
      // An expired order was never accepted (CHECK seller_orders_expired_unaccepted_check).
      accept: answered.flatMap((row) => {
        const answeredAt = row.acceptedAt ?? row.cancelledAt;
        return answeredAt === null || row.acceptTargetAt === null
          ? []
          : [
              {
                answeredAt: toInstant(answeredAt),
                acceptedAt: row.acceptedAt === null ? null : toInstant(row.acceptedAt),
                acceptTargetAt: toInstant(row.acceptTargetAt),
              },
            ];
      }),
    };
  }

  async saveFulfilment(market: MarketContext, sellerOrder: SellerOrder, from: Fulfilment) {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrder.id,
        fulfilment: from,
        // A cancelled seller order never leaves to-ship (CHECK seller_orders_cancelled_check).
        ...(from === 'to-ship' ? { cancelledAt: null } : {}),
      },
      data: {
        fulfilment: sellerOrder.fulfilment,
        carrier: sellerOrder.carrier,
        trackingRef: sellerOrder.trackingRef,
        shippedAt: sellerOrder.shippedAt === null ? null : toDate(sellerOrder.shippedAt),
        deliveredAt: sellerOrder.deliveredAt === null ? null : toDate(sellerOrder.deliveredAt),
        // A pickup or delivery ends a carrier problem (the domain clears it).
        deliveryAttention: sellerOrder.deliveryAttention,
      },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveReady(market: MarketContext, sellerOrder: SellerOrder) {
    if (sellerOrder.readyAt === null) return 'stale';
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrder.id,
        fulfilment: 'to-ship',
        readyAt: null,
        acceptedAt: { not: null },
        cancelledAt: null,
      },
      data: {
        readyAt: toDate(sellerOrder.readyAt),
        collectDeadlineAt:
          sellerOrder.collectDeadlineAt === null ? null : toDate(sellerOrder.collectDeadlineAt),
      },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveAccepted(market: MarketContext, sellerOrder: SellerOrder) {
    if (sellerOrder.acceptedAt === null) return 'stale';
    // Guarded: a seller order cancelled (or accepted by another tab) meanwhile matches no row. The
    // update holds the row lock until the unit ends, so a cancellation after it sees the mark.
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrder.id,
        fulfilment: 'to-ship',
        paidAt: { not: null },
        acceptedAt: null,
        cancelledAt: null,
      },
      data: {
        acceptedAt: toDate(sellerOrder.acceptedAt),
        readyDeadlineAt:
          sellerOrder.readyDeadlineAt === null ? null : toDate(sellerOrder.readyDeadlineAt),
      },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveAttention(market: MarketContext, sellerOrder: SellerOrder) {
    if (sellerOrder.deliveryAttention === null) return 'stale';
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrder.id,
        fulfilment: 'to-ship',
        deliveryAttention: null,
      },
      data: { deliveryAttention: sellerOrder.deliveryAttention },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async clearAttention(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    expected: DeliveryAttention,
  ) {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, deliveryAttention: expected },
      data: { deliveryAttention: null },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async replaceAttention(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    expected: DeliveryAttention,
    next: DeliveryAttention,
  ) {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrderId,
        deliveryAttention: expected,
        fulfilment: { in: ['to-ship', 'shipped'] },
        // A courier may hold a delivery of a part cancelled meanwhile: an admin must see that.
        ...(next === 'carrier-unknown' ? {} : { cancelledAt: null }),
      },
      data: { deliveryAttention: next },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveCarrierProblem(market: MarketContext, sellerOrder: SellerOrder) {
    if (sellerOrder.deliveryAttention === null) return 'stale';
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrder.id,
        fulfilment: { in: ['to-ship', 'shipped'] },
        cancelledAt: null,
        refundedInFull: false,
        OR: [
          { deliveryAttention: null },
          { deliveryAttention: { in: ['carrier-exception', 'carrier-cancelled'] } },
        ],
      },
      data: { deliveryAttention: sellerOrder.deliveryAttention },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveFallbackOverCap(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ) {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, fallbackOverCapAt: null },
      data: { fallbackOverCapAt: toDate(at) },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async saveCourierBooked(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ) {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, courierBookedAt: null },
      data: { courierBookedAt: toDate(at) },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async findUnrecordedShipments(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        inventoryRecordedAt: null,
        cancelledAt: null,
        fulfilment: { not: 'to-ship' },
      },
      include: SELLER_INCLUDE,
      orderBy: [{ shippedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async findUnrecordedLedger(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: { marketId: market.marketId, ledgerState: 'pending', order: { status: 'confirmed' } },
      include: SELLER_INCLUDE,
      orderBy: [{ ledgerAttempts: 'asc' }, { order: { confirmedAt: 'asc' } }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async countLedgerFailure(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const tx = this.prisma.tx(market);
    const updated = await tx.orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, ledgerState: 'pending' },
      data: { ledgerAttempts: { increment: 1 } },
    });
    if (updated.count === 0) return 0;
    // The increment holds the row's lock until the unit ends, so this reads our own count.
    const row = await tx.orderingSellerOrder.findFirst({
      where: { marketId: market.marketId, id: sellerOrderId },
      select: { ledgerAttempts: true },
    });
    return row?.ledgerAttempts ?? 0;
  }

  async markLedgerRecorded(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const marked = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, ledgerState: 'pending' },
      data: { ledgerState: 'recorded' },
    });
    return marked.count === 1;
  }

  async markCancelled(
    market: MarketContext,
    orderId: Id<'Order'>,
    at: Temporal.Instant,
  ): Promise<number> {
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        orderId,
        fulfilment: 'to-ship',
        readyAt: null,
        cancelledAt: null,
      },
      data: { cancelledAt: toDate(at), cancelKind: 'admin' },
    });
    return updated.count;
  }

  async markSellerOrderCancelled(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    cancellation: SellerOrderCancellation,
  ): Promise<'saved' | 'stale'> {
    // Guarded like the whole-order stamp: only a seller order still to ship, not ready and not
    // cancelled (an uncollected pickup: ready); a rejection or an expiry also only one never accepted. The update takes the row lock first,
    // so a ready mark or an acceptance that committed before it makes it match nothing, and none
    // can commit after it until the unit ends.
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrderId,
        fulfilment: 'to-ship',
        paidAt: { not: null },
        cancelledAt: null,
        // An uncollected pickup is the one cancel of a ready order: an accepted pickup, ready and
        // still waiting for its buyer (a handover that committed first moved it off to-ship).
        ...(cancellation.kind === 'uncollected'
          ? { readyAt: { not: null }, deliveryMethod: 'pickup', acceptedAt: { not: null } }
          : { readyAt: null }),
        ...(cancellation.kind === 'seller-rejected' || cancellation.kind === 'expired'
          ? { acceptedAt: null }
          : {}),
        ...(cancellation.kind === 'not-ready' ? { acceptedAt: { not: null } } : {}),
        // The platform's own cancels only where they apply (seller orders paid before them never).
        ...(cancellation.kind === 'expired' ||
        cancellation.kind === 'not-ready' ||
        cancellation.kind === 'uncollected'
          ? { autoCancelApplies: true }
          : {}),
      },
      data: {
        cancelledAt: toDate(cancellation.at),
        cancelKind: cancellation.kind,
        rejectReason: cancellation.kind === 'seller-rejected' ? cancellation.rejectReason : null,
      },
    });
    return updated.count === 0 ? 'stale' : 'saved';
  }

  async findAcceptanceExpired(market: MarketContext, now: Temporal.Instant, limit: number) {
    // The partial index seller_orders_market_id_accept_by_open_idx holds exactly the unanswered
    // seller orders, by deadline. Only those the core can refund (the order confirmed, captured,
    // with its PaymentIntent, as planPartCancel asks): one it would always refuse would otherwise
    // come back every run at the head of the queue and starve the rest of the batch (review, Sajad).
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        acceptBy: { lte: toDate(now) },
        acceptedAt: null,
        cancelledAt: null,
        fulfilment: 'to-ship',
        readyAt: null,
        paidAt: { not: null },
        autoCancelApplies: true,
        order: { status: 'confirmed', paymentState: 'captured' },
      },
      select: { orderId: true, id: true, sellerId: true, acceptBy: true },
      orderBy: [{ acceptBy: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.orderId as Id<'Order'>,
      sellerOrderId: row.id as Id<'SellerOrder'>,
      sellerId: row.sellerId as Id<'Seller'>,
      acceptBy: toInstant(row.acceptBy!),
    }));
  }

  async postponeDeadline(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    deadline: 'accept' | 'ready',
    until: Temporal.Instant,
  ) {
    const open = {
      marketId: market.marketId,
      id: sellerOrderId,
      fulfilment: 'to-ship',
      cancelledAt: null,
      readyAt: null,
    } as const;
    const at = toDate(until);
    const updated =
      deadline === 'accept'
        ? await this.prisma.tx(market).orderingSellerOrder.updateMany({
            where: { ...open, acceptedAt: null, acceptBy: { lt: at } },
            data: { acceptBy: at },
          })
        : await this.prisma.tx(market).orderingSellerOrder.updateMany({
            where: {
              ...open,
              acceptedAt: { not: null },
              // Null: the deadline is still worked out from the Market's grace.
              OR: [{ readyDeadlineAt: null }, { readyDeadlineAt: { lt: at } }],
            },
            data: { readyDeadlineAt: at },
          });
    return updated.count === 0 ? ('stale' as const) : ('saved' as const);
  }

  async findPickupsReadyDueBy(market: MarketContext, until: Temporal.Instant, limit: number) {
    // The partial index seller_orders_market_id_ready_deadline_open_idx, by deadline.
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        readyDeadlineAt: { not: null, lte: toDate(until) },
        deliveryMethod: 'pickup',
        acceptedAt: { not: null },
        readyAt: null,
        cancelledAt: null,
        fulfilment: 'to-ship',
        paidAt: { not: null },
        autoCancelApplies: true,
      },
      select: { id: true, sellerId: true },
      orderBy: [{ readyDeadlineAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      sellerOrderId: row.id as Id<'SellerOrder'>,
      sellerId: row.sellerId as Id<'Seller'>,
    }));
  }

  async findAcceptanceDueSoon(
    market: MarketContext,
    now: Temporal.Instant,
    leadMinutes: number,
    limit: number,
  ) {
    // The partial index seller_orders_market_id_accept_by_open_idx holds exactly the unanswered
    // seller orders, by deadline: this reads the few whose deadline falls in the next lead minutes.
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        acceptBy: { gt: toDate(now), lte: toDate(now.add({ minutes: leadMinutes })) },
        acceptedAt: null,
        acceptRemindedAt: null,
        cancelledAt: null,
        fulfilment: 'to-ship',
        readyAt: null,
        paidAt: { not: null },
      },
      select: { orderId: true, id: true, sellerId: true },
      orderBy: [{ acceptBy: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      orderId: row.orderId as Id<'Order'>,
      sellerOrderId: row.id as Id<'SellerOrder'>,
      sellerId: row.sellerId as Id<'Seller'>,
    }));
  }

  async markAcceptReminded(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    now: Temporal.Instant,
  ) {
    // Guarded, so one run reminds a seller order once and an order answered or expired meanwhile
    // matches no row; the update holds the row lock until the unit (and its event) commits.
    const updated = await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrderId,
        fulfilment: 'to-ship',
        paidAt: { not: null },
        acceptBy: { gt: toDate(now) },
        acceptedAt: null,
        acceptRemindedAt: null,
        cancelledAt: null,
        readyAt: null,
      },
      data: { acceptRemindedAt: toDate(now) },
    });
    return updated.count === 0 ? ('stale' as const) : ('saved' as const);
  }

  async findReadyOverdue(
    market: MarketContext,
    now: Temporal.Instant,
    graceHours: number,
    limit: number,
  ) {
    // The ready-by promise is never before the acceptance, so `accepted_at <= now - grace` holds
    // every due seller order; the partial index seller_orders_market_id_accepted_at_open_idx serves
    // it. A scheduled order is due exactly when its window start is past that too. Any other one
    // is due once its acceptance plus its frozen prep minutes (at most 2880) is past it: the
    // oldest acceptances come first and are read a few batches deep, then the domain's
    // readyDeadlineOf decides (and the cancelling unit decides again). No raw SQL (ADR-0030).
    // A stored deadline (ADR-0064) is due by itself, through the partial index
    // seller_orders_market_id_ready_deadline_open_idx; the two reads above skip those rows.
    const cutoff = toDate(now.subtract({ hours: graceHours }));
    const open = {
      marketId: market.marketId,
      acceptedAt: { not: null },
      readyAt: null,
      cancelledAt: null,
      fulfilment: 'to-ship',
      paidAt: { not: null },
      // Never a seller order paid before the automatic cancels existed: 20261130100000 gave it its
      // payment time as `accepted_at`, so it would read as accepted long ago (owner decision of
      // 30 Nov 2026, only new orders).
      autoCancelApplies: true,
      // Only orders the core can refund, so one it always refuses never starves the batch.
      order: { status: 'confirmed', paymentState: 'captured' },
    } as const;
    const select = {
      orderId: true,
      id: true,
      sellerId: true,
      acceptedAt: true,
      deliveryMethod: true,
      deliveryWindowStart: true,
      readyPrepMinutes: true,
      readyDeadlineAt: true,
    } as const;
    const unstored = { ...open, acceptedAt: { lte: cutoff }, readyDeadlineAt: null };
    const [stored, scheduled, others] = await Promise.all([
      this.prisma.tx(market).orderingSellerOrder.findMany({
        where: { ...open, readyDeadlineAt: { not: null, lte: toDate(now) } },
        select,
        orderBy: [{ readyDeadlineAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      this.prisma.tx(market).orderingSellerOrder.findMany({
        where: { ...unstored, deliveryMethod: 'scheduled', deliveryWindowStart: { lte: cutoff } },
        select,
        orderBy: [{ acceptedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      this.prisma.tx(market).orderingSellerOrder.findMany({
        where: { ...unstored, deliveryMethod: { not: 'scheduled' } },
        select,
        orderBy: [{ acceptedAt: 'asc' }, { id: 'asc' }],
        take: limit * READY_OVERDUE_SCAN_FACTOR,
      }),
    ]);
    return [...stored, ...scheduled, ...others]
      .filter((row) => {
        const deadline = readyDeadlineOf(
          {
            acceptedAt: optionalInstant(row.acceptedAt),
            deliveryMethod: row.deliveryMethod as DeliveryMethod,
            deliveryWindow:
              row.deliveryWindowStart === null
                ? null
                : { start: toInstant(row.deliveryWindowStart) },
            readyPrepMinutes: row.readyPrepMinutes,
            readyDeadlineAt: optionalInstant(row.readyDeadlineAt),
          },
          graceHours,
        );
        return deadline !== null && Temporal.Instant.compare(deadline, now) <= 0;
      })
      .sort((a, b) => a.acceptedAt!.getTime() - b.acceptedAt!.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map((row) => ({
        orderId: row.orderId as Id<'Order'>,
        sellerOrderId: row.id as Id<'SellerOrder'>,
        sellerId: row.sellerId as Id<'Seller'>,
        pickup: row.deliveryMethod === 'pickup',
      }));
  }

  async findPickupUncollected(
    market: MarketContext,
    now: Temporal.Instant,
    graceHours: number,
    limit: number,
  ) {
    // Due exactly when the ready mark is at or before now - grace (collectDeadlineOf). The partial
    // index seller_orders_market_id_pickup_ready_open_idx holds the ready pickups still waiting for
    // their buyer, by ready time. Only orders the core can refund, and none with a refund still
    // waiting for Stripe (the core answers ordering.refund-in-progress), so a run of those at the
    // head of the queue never starves the batch (review, Sajad). No raw SQL (ADR-0030). A stored
    // deadline (ADR-0064) is due by itself, through the partial index
    // seller_orders_market_id_collect_deadline_open_idx.
    const waiting = {
      marketId: market.marketId,
      deliveryMethod: 'pickup',
      fulfilment: 'to-ship',
      readyAt: { not: null },
      cancelledAt: null,
      acceptedAt: { not: null },
      paidAt: { not: null },
      // Never a pickup paid before the automatic cancels existed (owner decision of 30 Nov 2026,
      // only new orders): 20261130100000 gave it its payment time as `accepted_at`.
      autoCancelApplies: true,
      refunds: { none: { state: 'pending' } },
      order: { status: 'confirmed', paymentState: 'captured' },
    } as const;
    const select = { orderId: true, id: true, readyAt: true } as const;
    const [stored, unstored] = await Promise.all([
      this.prisma.tx(market).orderingSellerOrder.findMany({
        where: { ...waiting, collectDeadlineAt: { not: null, lte: toDate(now) } },
        select,
        orderBy: [{ collectDeadlineAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      this.prisma.tx(market).orderingSellerOrder.findMany({
        where: {
          ...waiting,
          readyAt: { not: null, lte: toDate(now.subtract({ hours: graceHours })) },
          collectDeadlineAt: null,
        },
        select,
        orderBy: [{ readyAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
    ]);
    return [...stored, ...unstored]
      .sort((a, b) => a.readyAt!.getTime() - b.readyAt!.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map((row) => ({
        orderId: row.orderId as Id<'Order'>,
        sellerOrderId: row.id as Id<'SellerOrder'>,
      }));
  }

  async findStockToRelease(market: MarketContext, limit: number) {
    // The partial index seller_orders_market_id_stock_to_release_idx holds exactly this queue.
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: { marketId: market.marketId, cancelledAt: { not: null }, stockReleasedAt: null },
      include: SELLER_INCLUDE,
      orderBy: [{ cancelledAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async markStockReleased(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: {
        marketId: market.marketId,
        id: sellerOrderId,
        cancelledAt: { not: null },
        stockReleasedAt: null,
      },
      data: { stockReleasedAt: toDate(at) },
    });
  }

  async markInventoryRecorded(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).orderingSellerOrder.updateMany({
      where: { marketId: market.marketId, id: sellerOrderId, inventoryRecordedAt: null },
      data: { inventoryRecordedAt: toDate(at) },
    });
  }
}

const SELLER_INCLUDE = { lines: true, order: true } as const;

/**
 * One accept-flow stage as `where` terms. The open stages sit inside To ship (the caller also
 * sets fulfilment to-ship and cancelled_at null): waiting for an answer (accepted_at null),
 * preparing (accepted, ready_at null) and ready (ready_at set). Closed is every cancelled order.
 */
const stageWhere = (stage: SellerListStage | null) => {
  switch (stage) {
    case null:
      return {};
    case 'awaiting-acceptance':
      return { acceptedAt: null };
    case 'preparing':
      return { acceptedAt: { not: null }, readyAt: null };
    case 'ready':
      return { readyAt: { not: null } };
    case 'closed':
      return { cancelledAt: { not: null } };
  }
};

/** The seller list's filter as a Market-scoped `where`: paid orders of this seller only. */
const sellerWhere = (market: MarketContext, sellerId: Id<'Seller'>, filter: SellerOrderFilter) => ({
  marketId: market.marketId,
  sellerId,
  ...(filter.fulfilment === null ? {} : { fulfilment: filter.fulfilment }),
  // The To ship tab lists what is left to pack: cancelled orders show under Closed and All.
  ...(filter.fulfilment === 'to-ship' ? { cancelledAt: null } : {}),
  ...stageWhere(filter.stage ?? null),
  ...(filter.reference?.kind === 'id'
    ? { OR: [{ id: filter.reference.id }, { orderId: filter.reference.id }] }
    : {}),
  ...(filter.reference?.kind === 'reference' && filter.reference.position !== null
    ? { position: filter.reference.position }
    : {}),
  order: {
    status: 'confirmed',
    ...(filter.reference?.kind === 'reference' ? { reference: filter.reference.code } : {}),
    ...(filter.accountId == null ? {} : { accountId: filter.accountId }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          confirmedAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
  },
});

/** Rows paid before the cursor, newest first: `(confirmed_at, id) < (cursor)`. */
const sellerCursor = (page: SellerOrderPage) =>
  page.after === null
    ? {}
    : {
        OR: [
          { order: { confirmedAt: { lt: toDate(page.after.confirmedAt) } } },
          { order: { confirmedAt: toDate(page.after.confirmedAt) }, id: { lt: page.after.id } },
        ],
      };

/** The frozen tax on the commission, or nothing. The CHECK keeps both columns together and valid. */
function withCommissionTax(row: {
  readonly commissionTaxRateBps: number | null;
  readonly commissionTaxMethod: string | null;
}): { readonly commissionTax?: CommissionTax } {
  const { commissionTaxRateBps: rateBps, commissionTaxMethod: method } = row;
  return rateBps === null || method === null
    ? {}
    : { commissionTax: { rateBps, method: method as CommissionTax['method'] } };
}

function toRecord(
  row: SellerOrderRow & {
    readonly orderId: string;
    readonly lines: readonly LineRow[];
    readonly order: {
      readonly reference: string;
      readonly accountId: string;
      readonly currency: string;
      readonly confirmedAt: Date | null;
      readonly shipToCiphertext: string | null;
      readonly commissionTaxRateBps: number | null;
      readonly commissionTaxMethod: string | null;
    };
  },
): SellerOrderRecord {
  if (row.order.confirmedAt === null) throw new Error('A paid order without its payment time');
  if (!isOrderReferenceCode(row.order.reference)) {
    throw new Error('A stored order reference is malformed');
  }
  return {
    sellerOrder: toSellerOrder(row),
    orderId: row.orderId as Id<'Order'>,
    orderReference: row.order.reference,
    accountId: row.order.accountId as Id<'Account'>,
    shipToSealed: row.order.shipToCiphertext,
    currency: row.order.currency,
    confirmedAt: toInstant(row.order.confirmedAt),
    commissionTax: withCommissionTax(row.order).commissionTax ?? null,
    lines: [...row.lines].sort(byOffer).map((l) => toLine(l, row.order.currency)),
  };
}
