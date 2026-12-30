import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CommissionRates } from '../application/use-cases/commission-rates.use-case';
import type { OwnCommissionOn } from '../application/use-cases/own-commission-on.use-case';
import type { RecordSellerOrderDelivered } from '../application/use-cases/record-seller-order-delivered.use-case';
import type { RecordRefund } from '../application/use-cases/record-refund.use-case';
import type { RecordSellerOrderPaid } from '../application/use-cases/record-seller-order-paid.use-case';
import type { RecordSellerCashback } from '../application/use-cases/record-seller-cashback.use-case';
import type { RecordSellerCashbackReturn } from '../application/use-cases/record-seller-cashback-return.use-case';
import type { RecordSellerPoints } from '../application/use-cases/record-seller-points.use-case';
import type { SellerOrderPayoutAnchorQuery } from '../application/use-cases/seller-order-payout-anchor.use-case';
import type { SellerOrderReleaseQuery } from '../application/use-cases/seller-order-release.use-case';
import type { SellerOrdersLostToDisputes } from '../application/use-cases/seller-orders-lost-to-disputes.use-case';
import type { SellerLostDisputes } from '../application/use-cases/seller-lost-disputes.use-case';
import type {
  CommissionPayoutsFacade,
  ExclusiveBuyer,
  SellerOffers,
  PaidSellerOrder,
  RefundedSellerOrder,
  SellerCashback,
  SellerCashbackReturn,
  SellerOrderDelivered,
  SellerPointsEntry,
} from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class CommissionPayoutsFacadeImplementation implements CommissionPayoutsFacade {
  constructor(
    private readonly rates: CommissionRates,
    private readonly recordPaid: RecordSellerOrderPaid,
    private readonly recordRefunded: RecordRefund,
    private readonly recordDelivered: RecordSellerOrderDelivered,
    private readonly lostDisputes: SellerLostDisputes,
    private readonly ownCommission: OwnCommissionOn,
    private readonly recordCashback: RecordSellerCashback,
    private readonly payoutAnchor: SellerOrderPayoutAnchorQuery,
    private readonly recordCashbackReturn: RecordSellerCashbackReturn,
    private readonly release: SellerOrderReleaseQuery,
    private readonly lostToDisputes: SellerOrdersLostToDisputes,
    private readonly sellerPoints: RecordSellerPoints,
  ) {}

  sellerOrderRelease(context: CallContext, sellerOrderId: Id<'SellerOrder'>) {
    return this.release.execute(context, sellerOrderId);
  }

  sellerOrdersLostToDisputes(context: CallContext, since: Temporal.Instant) {
    return this.lostToDisputes.execute(context, { since });
  }

  recordSellerCashbackReturn(context: CallContext, returned: SellerCashbackReturn) {
    return this.recordCashbackReturn.execute(context, returned);
  }

  recordSellerPoints(context: CallContext, entry: SellerPointsEntry) {
    return this.sellerPoints.execute(context, entry);
  }

  sellerOrderPayoutAnchor(context: CallContext, sellerOrderId: Id<'SellerOrder'>) {
    return this.payoutAnchor.execute(context, sellerOrderId);
  }

  recordSellerCashback(context: CallContext, cashback: SellerCashback) {
    return this.recordCashback.execute(context, cashback);
  }

  commissionRates(
    context: CallContext,
    sellers: readonly SellerOffers[],
    exclusive: ExclusiveBuyer | null = null,
  ) {
    return this.rates.execute(context, { sellers, exclusive });
  }

  async ownCommissionOn(
    context: CallContext,
    { amount, ...line }: Parameters<CommissionPayoutsFacade['ownCommissionOn']>[1],
  ) {
    const answer = await this.ownCommission.execute(context, { ...line, amounts: [amount] });
    return answer.ok ? ok(answer.value[0]!) : answer;
  }

  ownCommissionsOn(
    context: CallContext,
    request: Parameters<CommissionPayoutsFacade['ownCommissionsOn']>[1],
  ) {
    return this.ownCommission.execute(context, request);
  }

  recordSellerOrderPaid(context: CallContext, paid: PaidSellerOrder) {
    return this.recordPaid.execute(context, paid);
  }

  recordRefund(context: CallContext, refund: RefundedSellerOrder) {
    return this.recordRefunded.execute(context, refund);
  }

  recordSellerOrderDelivered(context: CallContext, delivered: SellerOrderDelivered) {
    return this.recordDelivered.execute(context, delivered);
  }

  sellerLostDisputes(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return this.lostDisputes.execute(context, {
      sellerId,
      windows: windows.map((w) => ({ from: w.from.toString(), to: w.to.toString() })),
    });
  }
}
