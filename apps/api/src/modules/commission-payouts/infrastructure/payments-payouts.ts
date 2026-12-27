import { money } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type {
  PaymentsAccountMatchFacade,
  PaymentsFacade,
  PaymentsTransferPermitFacade,
} from '../../payments';
import type {
  AbandonAnswer,
  InstructAnswer,
  PaymentsPayouts,
  PermitAnswer,
  PlatformBalance,
  StoredTransfer,
  TransferLookup,
} from '../application/ports/payout-gateways';

/**
 * {@link PaymentsPayouts} on the payments facade, called as the system actor. `payments.unavailable`
 * and any refusal of the call itself are `unavailable`: an unknown outcome, never "not sent".
 */
export class PaymentsFacadePayouts implements PaymentsPayouts {
  constructor(
    private readonly payments: PaymentsFacade,
    private readonly permits: PaymentsTransferPermitFacade,
    private readonly accounts: Pick<PaymentsAccountMatchFacade, 'payoutAccountChange'>,
  ) {}

  async permitAboveLimit(
    context: CallContext,
    request: Parameters<PaymentsPayouts['permitAboveLimit']>[1],
  ): Promise<PermitAnswer | 'unavailable'> {
    const result = await this.permits.permitAboveLimit(context, {
      instructionKey: request.instructionKey,
      sellerId: request.sellerId,
      amount: money(request.amountMinor, request.currency),
      reason: request.reason,
      proofSubject: request.proofSubject,
    });
    if (result.ok) return { kind: 'granted' };
    switch (result.error.code) {
      case 'second-factor.required':
      case 'second-factor.enrolment-required':
        return { kind: 'step-up', code: result.error.code };
      case 'payments.transfer.account-not-ready':
        return { kind: 'account-not-ready' };
      case 'access.denied':
        return { kind: 'not-allowed' };
      default:
        return 'unavailable';
    }
  }

  async accountChangedSince(context: CallContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    const result = await this.accounts.payoutAccountChange(context, sellerId, since);
    return result.ok ? result.value.changed : ('unavailable' as const);
  }

  async lastAccountChange(context: CallContext, sellerId: Id<'Seller'>) {
    const result = await this.permits.lastPayoutAccountChange(context, sellerId);
    return result.ok ? result.value : ('unavailable' as const);
  }

  async readiness(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const result = await this.payments.payoutReadiness(context, sellerIds);
    if (!result.ok) return 'unavailable' as const;
    return new Map(
      result.value.map((row): [Id<'Seller'>, boolean] => [row.sellerId as Id<'Seller'>, row.ready]),
    );
  }

  async instruct(
    context: CallContext,
    request: {
      readonly instructionKey: string;
      readonly sellerId: Id<'Seller'>;
      readonly amountMinor: bigint;
      readonly currency: string;
      readonly reference: string;
    },
  ): Promise<InstructAnswer | 'unavailable'> {
    const result = await this.payments.instructTransfer(context, {
      instructionKey: request.instructionKey,
      sellerId: request.sellerId,
      amount: money(request.amountMinor, request.currency),
      reference: request.reference,
    });
    if (!result.ok) return 'unavailable';
    return result.value;
  }

  async lookup(
    context: CallContext,
    instructionKeys: readonly string[],
  ): Promise<readonly TransferLookup[] | 'unavailable'> {
    const result = await this.payments.transferByKey(context, instructionKeys);
    if (!result.ok) return 'unavailable';
    return result.value.map((row) => ({
      instructionKey: row.instructionKey,
      state: row.state,
      transferExecutionId: row.transferExecutionId,
      amountMinor: row.amount?.amount ?? null,
      currency: row.amount?.currency ?? null,
      balanceTooLow: row.balanceTooLow,
      reversedMinor: row.reversed?.amount ?? 0n,
    }));
  }

  async platformBalance(context: CallContext): Promise<PlatformBalance | 'unavailable'> {
    const result = await this.payments.platformBalance(context);
    if (!result.ok) return 'unavailable';
    const { available, pending, readAt } = result.value;
    return {
      currency: available.currency,
      availableMinor: available.amount,
      pendingMinor: pending.amount,
      readAt,
    };
  }

  async transferOf(
    context: CallContext,
    transferExecutionId: string,
  ): Promise<StoredTransfer | null | 'unavailable'> {
    const result = await this.payments.transferOf(context, transferExecutionId);
    if (!result.ok) return 'unavailable';
    const row = result.value;
    if (row === null) return null;
    return {
      instructionKey: row.instructionKey,
      state: row.state,
      sellerId: row.sellerId,
      amountMinor: row.amount?.amount ?? null,
      currency: row.amount?.currency ?? null,
      reversedMinor: row.reversed?.amount ?? 0n,
    };
  }

  async abandon(
    context: CallContext,
    instructionKey: string,
  ): Promise<AbandonAnswer | 'unavailable'> {
    const result = await this.payments.abandonTransfer(context, instructionKey);
    if (!result.ok) return 'unavailable';
    return result.value.kind === 'abandoned'
      ? { kind: 'abandoned' }
      : result.value.kind === 'still-abandoned'
        ? { kind: 'still-abandoned' }
        : result.value.kind === 'already-sent'
          ? { kind: 'already-sent', transferExecutionId: result.value.transferExecutionId }
          : { kind: 'in-flight' };
  }
}
