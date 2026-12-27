import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MoneyCheckReader } from '../application/ports/money-check.reader';
import {
  MAX_MONEY_CHECK_ROWS,
  type CardPaymentFact,
  type CardPaymentsOfDayRequest,
  type CardRefundFact,
  type MoneyCheckCursor,
  type MoneyCheckDayRequest,
  type MoneyCheckNamedRequest,
  type MoneyCheckPage,
} from '../contracts/ordering-money-check.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const PAYMENT = {
  id: true,
  stripePaymentIntentId: true,
  paymentState: true,
  totalAmount: true,
  creditAmount: true,
  currency: true,
} as const;
const REFUND = {
  id: true,
  orderId: true,
  state: true,
  cardSettledAt: true,
  grossAmount: true,
  creditAmount: true,
  currency: true,
  stripeRefundId: true,
} as const;

const toPayment = (row: {
  id: string;
  stripePaymentIntentId: string | null;
  paymentState: string;
  totalAmount: bigint;
  creditAmount: bigint;
  currency: string;
}): CardPaymentFact => ({
  orderId: row.id,
  paymentIntentId: row.stripePaymentIntentId,
  // The CHECK keeps it to the known values.
  paymentState: row.paymentState as CardPaymentFact['paymentState'],
  cardMinor: row.totalAmount - row.creditAmount,
  currency: row.currency,
});

const toRefund = (row: {
  id: string;
  orderId: string;
  state: string;
  cardSettledAt: Date | null;
  grossAmount: bigint;
  creditAmount: bigint;
  currency: string;
  stripeRefundId: string | null;
}): CardRefundFact => ({
  refundId: row.id,
  orderId: row.orderId,
  cardState: row.cardSettledAt === null ? (row.state as CardRefundFact['cardState']) : 'succeeded',
  cardMinor: row.grossAmount - row.creditAmount,
  currency: row.currency,
  stripeRefundId: row.stripeRefundId,
});

/** One page of rows read with one more than it holds; the cursor is where the page ended. */
function pageOf<R extends { readonly id: string }, T>(
  rows: readonly R[],
  at: (row: R) => Date,
  item: (row: R) => T,
  keep: (item: T) => boolean,
): MoneyCheckPage<T> {
  const page = rows.slice(0, MAX_MONEY_CHECK_ROWS);
  const last = rows.length > page.length ? page.at(-1) : undefined;
  return {
    items: page.map(item).filter(keep),
    next:
      last === undefined
        ? null
        : { at: Temporal.Instant.fromEpochMilliseconds(at(last).getTime()), id: last.id },
  };
}

/** Rows after the cursor inside the window, on `column` and then the id. */
const inWindow = (
  column: 'confirmedAt' | 'createdAt' | 'settledAt',
  { from, to }: MoneyCheckDayRequest['window'],
  after: MoneyCheckCursor | null,
) => ({
  [column]: { gte: toDate(after === null ? from : after.at), lt: toDate(to) },
  ...(after === null
    ? {}
    : {
        OR: [
          { [column]: { gt: toDate(after.at) } },
          { [column]: toDate(after.at), id: { gt: after.id } },
        ],
      }),
});

/**
 * {@link MoneyCheckReader} on `ordering.orders` and `ordering.refunds`, every read with the Market.
 * A day is read by the time the money moved: confirmed orders on their (market, confirmed_at, id)
 * index, refunds on (market, settled_at, id); both partial.
 */
export class PrismaMoneyCheckReader implements MoneyCheckReader {
  constructor(private readonly prisma: PrismaService) {}

  async cardPaymentsOfDay(
    market: MarketContext,
    { group, window, after }: CardPaymentsOfDayRequest,
  ) {
    const column = group === 'confirmed' ? 'confirmedAt' : 'createdAt';
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        ...(group === 'confirmed'
          ? { status: 'confirmed' }
          : { status: { in: ['pending-payment', 'cancelled'] }, paymentState: 'captured' }),
        ...inWindow(column, window, after),
      },
      orderBy: [{ [column]: 'asc' }, { id: 'asc' }],
      take: MAX_MONEY_CHECK_ROWS + 1,
      select: { ...PAYMENT, confirmedAt: true, createdAt: true },
    });
    return pageOf(
      rows,
      (row) => (group === 'confirmed' ? row.confirmedAt! : row.createdAt),
      toPayment,
      ({ cardMinor }) => cardMinor > 0n,
    );
  }

  async cardPayments(market: MarketContext, { ids, providerRefs }: MoneyCheckNamedRequest) {
    if (ids.length + providerRefs.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        OR: [{ id: { in: [...ids] } }, { stripePaymentIntentId: { in: [...providerRefs] } }],
      },
      select: PAYMENT,
    });
    return rows.map(toPayment);
  }

  async cardRefundsOfDay(market: MarketContext, { window, after }: MoneyCheckDayRequest) {
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        state: 'succeeded',
        ...inWindow('settledAt', window, after),
      },
      orderBy: [{ settledAt: 'asc' }, { id: 'asc' }],
      take: MAX_MONEY_CHECK_ROWS + 1,
      select: { ...REFUND, settledAt: true },
    });
    return pageOf(
      rows,
      (row) => row.settledAt!,
      toRefund,
      ({ cardMinor }) => cardMinor > 0n,
    );
  }

  async cardRefunds(market: MarketContext, { ids, providerRefs }: MoneyCheckNamedRequest) {
    if (ids.length + providerRefs.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingRefund.findMany({
      where: {
        marketId: market.marketId,
        OR: [{ id: { in: [...ids] } }, { stripeRefundId: { in: [...providerRefs] } }],
      },
      select: REFUND,
    });
    return rows.map(toRefund);
  }
}
