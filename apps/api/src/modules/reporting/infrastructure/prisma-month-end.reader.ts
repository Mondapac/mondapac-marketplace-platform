import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MonthEndReader } from '../application/ports/month-end-reader';
import { parseMarketDay, type MarketDay } from '../domain/facts';
import type { MonthEndFees } from '../domain/month-end-books';
import { MONTH_END_MAX_ROWS } from '../domain/month-end-package';
import { dayToDate } from './prisma-fact-store';

const toDay = (date: Date): MarketDay => parseMarketDay(date.toISOString().slice(0, 10));

/** {@link MonthEndReader} on `seller_orders`, `refunds`, `ledger_entries`, `fee_charges` and `courier_invoices`. */
export class PrismaMonthEndReader implements MonthEndReader {
  constructor(private readonly prisma: PrismaService) {}

  async books(market: MarketContext, days: { readonly from: MarketDay; readonly to: MarketDay }) {
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const within = { gte: dayToDate(days.from), lte: dayToDate(days.to) };

    const invoices = await client.reportingCourierInvoice.findMany({
      where: { ...scope, issuedOn: within },
      select: {
        invoiceId: true,
        issuedOn: true,
        fleet: true,
        currency: true,
        billedAmount: true,
        billedTaxAmount: true,
      },
      orderBy: [{ issuedOn: 'asc' }, { invoiceId: 'asc' }],
      take: MONTH_END_MAX_ROWS + 1,
    });
    if (invoices.length > MONTH_END_MAX_ROWS) return null;

    const sales = await client.reportingSellerOrder.groupBy({
      by: ['paidDay', 'currency'],
      where: { ...scope, paidDay: within },
      _count: { _all: true },
      _sum: {
        goodsAmount: true,
        goodsTaxAmount: true,
        shippingAmount: true,
        shippingTaxAmount: true,
      },
      orderBy: [{ paidDay: 'asc' }, { currency: 'asc' }],
    });
    const untaxed = await client.reportingSellerOrder.groupBy({
      by: ['paidDay', 'currency'],
      where: {
        ...scope,
        paidDay: within,
        shippingAmount: { gt: 0n },
        OR: [{ shippingTaxRecorded: false }, { shippingTaxRecorded: null }],
      },
      _count: { _all: true },
    });
    const refunds = await client.reportingRefund.groupBy({
      by: ['refundDay', 'currency'],
      where: { ...scope, refundDay: within },
      _count: { _all: true },
      _sum: { amount: true, taxAmount: true, shippingAmount: true, shippingTaxAmount: true },
      orderBy: [{ refundDay: 'asc' }, { currency: 'asc' }],
    });
    const commission = await client.reportingLedgerEntry.groupBy({
      by: ['marketDay', 'kind', 'currency'],
      where: { ...scope, marketDay: within },
      _count: { _all: true },
      _sum: { amount: true },
      orderBy: [{ marketDay: 'asc' }, { kind: 'asc' }, { currency: 'asc' }],
    });
    const fees = await client.reportingFeeCharge.groupBy({
      by: ['chargedDay', 'kind', 'currency'],
      where: { ...scope, chargedDay: within },
      // `taxAmount` counts the fees that state one.
      _count: { _all: true, taxAmount: true },
      _sum: { amount: true, taxAmount: true },
      orderBy: [{ chargedDay: 'asc' }, { kind: 'asc' }, { currency: 'asc' }],
    });
    return {
      sales: sales.flatMap((row) => {
        // The filter leaves no order out that was paid; one without a day was not.
        if (row.paidDay === null) return [];
        const day = toDay(row.paidDay);
        return [
          {
            day,
            currency: row.currency,
            storeOrders: row._count._all,
            goods: row._sum.goodsAmount ?? 0n,
            goodsTax: row._sum.goodsTaxAmount ?? 0n,
            delivery: row._sum.shippingAmount ?? 0n,
            deliveryTax: row._sum.shippingTaxAmount ?? 0n,
            deliveryTaxNotKnown:
              untaxed.find(
                ({ paidDay, currency }) =>
                  paidDay !== null && toDay(paidDay) === day && currency === row.currency,
              )?._count._all ?? 0,
          },
        ];
      }),
      refunds: refunds.map((row) => ({
        day: toDay(row.refundDay),
        currency: row.currency,
        refunds: row._count._all,
        amount: row._sum.amount ?? 0n,
        tax: row._sum.taxAmount ?? 0n,
        delivery: row._sum.shippingAmount ?? 0n,
        deliveryTax: row._sum.shippingTaxAmount ?? 0n,
      })),
      commission: commission.map((row) => ({
        day: toDay(row.marketDay),
        kind: row.kind,
        currency: row.currency,
        entries: row._count._all,
        amount: row._sum.amount ?? 0n,
      })),
      fees: fees.map((row) => ({
        day: toDay(row.chargedDay),
        // The CHECK holds it to its closed list.
        kind: row.kind as MonthEndFees['kind'],
        currency: row.currency,
        fees: row._count._all,
        amount: row._sum.amount ?? 0n,
        tax: row._sum.taxAmount ?? 0n,
        withoutTax: row._count._all - row._count.taxAmount,
      })),
      invoices: invoices.map((row) => ({
        invoiceId: row.invoiceId,
        day: toDay(row.issuedOn),
        fleet: row.fleet,
        currency: row.currency,
        billed: row.billedAmount,
        tax: row.billedTaxAmount,
      })),
      ordersWithUnknownFees: await client.reportingOrderNetRevenue.count({
        where: { ...scope, paidDay: within, OR: [{ feesComplete: false }, { feesComplete: null }] },
      }),
    };
  }

  async firstSaleDay(market: MarketContext): Promise<MarketDay | null> {
    const first = await this.prisma.tx(market).reportingSellerOrder.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, paidDay: { not: null } },
      select: { paidDay: true },
      orderBy: { paidDay: 'asc' },
    });
    return first?.paidDay == null ? null : toDay(first.paidDay);
  }
}
