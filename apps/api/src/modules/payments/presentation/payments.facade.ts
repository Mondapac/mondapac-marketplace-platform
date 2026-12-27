import type { CallContext } from '@mondapac/shared-kernel';
import type { AbandonTransfer } from '../application/use-cases/abandon-transfer.use-case';
import type { DisputeOfQuery } from '../application/use-cases/dispute-of.use-case';
import type { InstructTransfer } from '../application/use-cases/instruct-transfer.use-case';
import type { CompareOrderCard } from '../application/use-cases/compare-order-card.use-case';
import type { DisputesOfOrderQuery } from '../application/use-cases/disputes-of-order.use-case';
import type { PlatformBalanceQuery } from '../application/use-cases/platform-balance.use-case';
import type { OpenDisputeAmong } from '../application/use-cases/open-dispute-among.use-case';
import type { PayoutReadinessQuery } from '../application/use-cases/payout-readiness.use-case';
import type { TransferByKeyQuery } from '../application/use-cases/transfer-by-key.use-case';
import type { TransferOfQuery } from '../application/use-cases/transfer-of.use-case';
import type { CardComparisonRequest, InstructTransferRequest, PaymentsFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class PaymentsFacadeImplementation implements PaymentsFacade {
  constructor(
    private readonly readiness: PayoutReadinessQuery,
    private readonly disputes: DisputeOfQuery,
    private readonly instruct: InstructTransfer,
    private readonly byKey: TransferByKeyQuery,
    private readonly abandon: AbandonTransfer,
    private readonly orderDisputes: DisputesOfOrderQuery,
    private readonly cards: CompareOrderCard,
    private readonly openDisputes: OpenDisputeAmong,
    private readonly balance: PlatformBalanceQuery,
    private readonly transfer: TransferOfQuery,
  ) {}

  payoutReadiness(context: CallContext, sellerIds: readonly string[]) {
    return this.readiness.execute(context, sellerIds);
  }

  disputeOf(context: CallContext, disputeIds: readonly string[]) {
    return this.disputes.execute(context, disputeIds);
  }

  instructTransfer(context: CallContext, request: InstructTransferRequest) {
    return this.instruct.execute(context, request);
  }

  transferByKey(context: CallContext, instructionKeys: readonly string[]) {
    return this.byKey.execute(context, instructionKeys);
  }

  transferOf(context: CallContext, transferExecutionId: string) {
    return this.transfer.execute(context, transferExecutionId);
  }

  abandonTransfer(context: CallContext, instructionKey: string) {
    return this.abandon.execute(context, instructionKey);
  }

  platformBalance(context: CallContext) {
    return this.balance.execute(context);
  }

  disputesOfOrder(context: CallContext, orderId: string) {
    return this.orderDisputes.execute(context, orderId);
  }

  openDisputeAmong(context: CallContext, orderIds: readonly string[]) {
    return this.openDisputes.execute(context, orderIds);
  }

  compareOrderCard(context: CallContext, request: CardComparisonRequest) {
    return this.cards.execute(context, request);
  }
}
