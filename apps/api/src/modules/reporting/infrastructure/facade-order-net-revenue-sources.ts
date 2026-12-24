import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionPayoutsReportingFacade,
  LedgerNetRevenueEntry,
} from '../../commission-payouts';
import type { OrderingReportingFacade, OrderNetRevenueFacts } from '../../ordering';
import type { PaymentsReportingFacade } from '../../payments';
import type { PromotionsReportingFacade } from '../../promotions';
import type { WalletReportingFacade } from '../../wallet';
import {
  NET_REVENUE_BATCH,
  type OrderNetRevenueRead,
  type OrderNetRevenueSources,
} from '../application/ports/order-net-revenue-sources';
import type { SourceUnavailable } from '../application/ports/report-sources';
import type { PlatformCredit, PlatformCreditSource } from '../domain/order-net-revenue';

type OrderId = Id<'Order'>;
type SellerOrderId = Id<'SellerOrder'>;

const unavailable = (owner: string, code: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause: `${owner} ${code}`,
});

/** The rows of each id, in the order they came. */
function groupBy<T>(
  rows: readonly T[],
  key: (row: T) => string,
): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return groups;
}

/** {@link OrderNetRevenueSources} on the owners' public reporting facades. */
export class FacadeOrderNetRevenueSources implements OrderNetRevenueSources {
  constructor(
    private readonly ordering: Pick<
      OrderingReportingFacade,
      'orderNetRevenueFacts' | 'deliveryReportFacts'
    >,
    private readonly ledger: Pick<
      CommissionPayoutsReportingFacade,
      'ledgerReportEntries' | 'ledgerNetRevenueEntries'
    >,
    private readonly promotions: Pick<
      PromotionsReportingFacade,
      'cashbackOfOrders' | 'referralCredits'
    >,
    private readonly payments: PaymentsReportingFacade,
    private readonly wallet: Pick<WalletReportingFacade, 'adminCredits'>,
  ) {}

  /**
   * The order of the reads matters. Ordering comes before the ledger: what it marks as recorded has
   * its rows there. The commission comes before the refund rows: a refund posted between the two is
   * then seen by its `refund-sale`. The fees come before the disputes, and the disputes before the
   * ledger rows of their decisions.
   */
  async orders(
    context: CallContext,
    orderIds: readonly string[],
    now: () => Temporal.Instant,
  ): Promise<Result<readonly OrderNetRevenueRead[], SourceUnavailable>> {
    if (orderIds.length === 0) return ok([]);
    const goodsAt = now();
    const facts = await this.ordering.orderNetRevenueFacts(context, {
      orderIds: orderIds as readonly OrderId[],
    });
    if (!facts.ok) return err(unavailable('ordering', facts.error.code));
    if (facts.value.length === 0) return ok([]);
    const paid = facts.value.map((fact) => fact.orderId);
    const orderOf = new Map<string, OrderId>(
      facts.value.flatMap((fact) =>
        fact.sellerOrders.map((part) => [part.sellerOrderId, fact.orderId] as const),
      ),
    );
    const sellerOrderIds = [...orderOf.keys()] as SellerOrderId[];
    // A courier seller order is one ordering has delivery facts for: a pickup has none.
    const couriers = await this.batched(sellerOrderIds, 'ordering', (ids) =>
      this.ordering.deliveryReportFacts(context, { sellerOrderIds: ids }),
    );
    if (!couriers.ok) return couriers;
    const commission = await this.batched(sellerOrderIds, 'commission-payouts', (ids) =>
      this.ledger.ledgerReportEntries(context, { sellerOrderIds: ids }),
    );
    if (!commission.ok) return commission;
    const reversals = await this.reversals(context, sellerOrderIds);
    if (!reversals.ok) return reversals;

    const cashbackAt = now();
    const cashback = await this.promotions.cashbackOfOrders(context, { orderIds: paid });
    if (!cashback.ok) return err(unavailable('promotions', cashback.error.code));
    const feesAt = now();
    const fees = await this.payments.orderFeeFacts(context, { orderIds: paid });
    if (!fees.ok) return err(unavailable('payments', fees.error.code));
    const disputesAt = now();
    const disputes = await this.payments.orderDisputeFacts(context, { orderIds: paid });
    if (!disputes.ok) return err(unavailable('payments', disputes.error.code));
    // Disputes are rare: only their orders are asked for again.
    const disputed = new Set<string>(disputes.value.map((dispute) => dispute.orderId));
    const decisions = await this.reversals(
      context,
      sellerOrderIds.filter((id) => disputed.has(orderOf.get(id) ?? '')),
    );
    if (!decisions.ok) return decisions;

    const courierIds = new Set<string>(couriers.value.map((fact) => fact.sellerOrderId));
    const byOrder = (row: { readonly sellerOrderId: SellerOrderId }) =>
      orderOf.get(row.sellerOrderId) ?? '';
    const commissionOf = groupBy(commission.value, byOrder);
    const reversalsOf = groupBy(reversals.value, byOrder);
    const decisionsOf = groupBy(decisions.value, byOrder);
    const cashbackOf = groupBy(cashback.value, (credit) => credit.orderId ?? '');
    const feesOf = new Map(fees.value.map((fee) => [fee.orderId, fee]));
    const disputesOf = groupBy(disputes.value, (dispute) => dispute.orderId);
    return ok(
      facts.value.map((fact): OrderNetRevenueRead => {
        const fee = feesOf.get(fact.orderId);
        return {
          goods: {
            value: {
              ...goodsFacts(fact, courierIds),
              refundSales: (reversalsOf.get(fact.orderId) ?? [])
                .filter((row) => row.kind === 'refund-sale')
                .map((row) => ({
                  refundId: row.sourceId,
                  orderLineId: row.orderLineId,
                  amount: row.amount,
                })),
              ledgerCommission: (commissionOf.get(fact.orderId) ?? []).reduce((total, row) => {
                if (row.kind === 'commission') return total + row.amount;
                return row.kind === 'refund-commission' ? total - row.amount : total;
              }, 0n),
            },
            readAt: goodsAt,
          },
          cashback: { value: cashbackOf.get(fact.orderId) ?? [], readAt: cashbackAt },
          fees: {
            value: { state: fee?.state ?? 'waiting', charges: fee?.charges ?? [] },
            readAt: feesAt,
          },
          disputes: {
            value: {
              disputes: disputesOf.get(fact.orderId) ?? [],
              ledger: (decisionsOf.get(fact.orderId) ?? [])
                .filter((row) => row.kind !== 'refund-sale')
                .map((row) => ({
                  disputeId: row.sourceId,
                  kind: row.kind === 'dispute-debit' ? 'repaid' : 'given-back',
                  amount: row.amount,
                })),
            },
            readAt: disputesAt,
          },
        };
      }),
    );
  }

  async credits(
    context: CallContext,
    source: PlatformCreditSource,
    creditIds: readonly string[],
  ): Promise<Result<readonly PlatformCredit[], SourceUnavailable>> {
    if (creditIds.length === 0) return ok([]);
    if (source === 'wallet') {
      const read = await this.wallet.adminCredits(context, {
        creditIds: creditIds as readonly Id<'WalletCreditRequest'>[],
      });
      if (!read.ok) return err(unavailable('wallet', read.error.code));
      return ok(
        read.value.map((credit) => ({
          source,
          creditId: credit.creditId,
          kind: 'admin-credit',
          currency: credit.currency,
          givenAt: credit.givenAt,
          amount: credit.amount,
          takenBack: 0n,
        })),
      );
    }
    const read = await this.promotions.referralCredits(context, {
      creditIds: creditIds as readonly Id<'PromotionCredit'>[],
    });
    if (!read.ok) return err(unavailable('promotions', read.error.code));
    return ok(
      read.value.flatMap((credit): PlatformCredit[] => {
        // A cashback belongs to its order, and a seller's reward is the seller's money.
        if (credit.kind === 'cashback' || credit.funding === 'SELLER') return [];
        const paid = credit.state !== 'failed';
        return [
          {
            source,
            creditId: credit.creditId,
            kind: credit.kind,
            currency: credit.currency,
            givenAt: credit.givenAt,
            amount: paid ? credit.amount : 0n,
            takenBack: paid ? credit.clawedBack : 0n,
          },
        ];
      }),
    );
  }

  private reversals(
    context: CallContext,
    sellerOrderIds: readonly SellerOrderId[],
  ): Promise<Result<readonly LedgerNetRevenueEntry[], SourceUnavailable>> {
    return this.batched(sellerOrderIds, 'commission-payouts', (ids) =>
      this.ledger.ledgerNetRevenueEntries(context, { sellerOrderIds: ids }),
    );
  }

  /** An order can hold several seller orders, and an owner refuses more than its limit, or none. */
  private async batched<T>(
    ids: readonly SellerOrderId[],
    owner: string,
    read: (
      ids: readonly SellerOrderId[],
    ) => Promise<Result<readonly T[], { readonly code: string }>>,
  ): Promise<Result<readonly T[], SourceUnavailable>> {
    const rows: T[] = [];
    for (let start = 0; start < ids.length; start += NET_REVENUE_BATCH) {
      const page = await read(ids.slice(start, start + NET_REVENUE_BATCH));
      if (!page.ok) return err(unavailable(owner, page.error.code));
      rows.push(...page.value);
    }
    return ok(rows);
  }
}

const goodsFacts = (fact: OrderNetRevenueFacts, courierIds: ReadonlySet<string>) => ({
  orderId: fact.orderId,
  currency: fact.currency,
  paidAt: fact.paidAt,
  sellerOrders: fact.sellerOrders.map((part) => ({
    sellerOrderId: part.sellerOrderId,
    ledgerState: part.ledgerState,
    courier: courierIds.has(part.sellerOrderId),
    lines: part.lines,
  })),
  refunds: fact.refunds.map((refund) => ({
    refundId: refund.refundId,
    lossBearer: refund.lossBearer,
    ledgerRecorded: refund.ledgerRecordedAt !== null,
    lines: refund.lines,
  })),
});
