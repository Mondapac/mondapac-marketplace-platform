import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpCheck,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  PermitTransferFailure,
  PermitTransferRequest,
} from '../../contracts/payments-transfer-permit.facade';
import { PAYMENTS_TRANSFER_PERMIT_ABOVE_LIMIT } from '../../contracts/permissions';
import { TransferPermitGranted } from '../../domain/audit';
import { isReady } from '../../domain/connected-account';
import { isTransferPermitReason } from '../../domain/transfer-permit';
import type { PaymentsDependencies } from '../payments-dependencies';
import type { TransferPermitStore } from '../ports/transfer-permit-store';

/** The approval whose two-step code this asks for: fixed here, never taken from the caller. */
export const PERMIT_STEP_UP_ACTION = 'commission-payouts.payout.approve';

export interface PermitTransferDependencies extends Pick<
  PaymentsDependencies,
  'unitOfWork' | 'accounts' | 'policy' | 'audit' | 'ids' | 'clock'
> {
  readonly permits: TransferPermitStore;
  readonly stepUp: StepUpCheck;
}

/**
 * `payments.permit-transfer-above-limit`: an admin permits one transfer above the Market's limit
 * (accounting 0.4). Rule `permissions [payments.transfer.permit-above-limit]`, an admin session of
 * the admin's own, and a fresh two-step code given for the approval of this payout, total and
 * reason. The code is checked, not spent: the approval in commission-payouts spends it right after.
 * The permit is for one key, seller, amount and bank account; `instructTransfer` compares them all.
 */
export class PermitTransferAboveLimit extends UseCase<
  PermitTransferRequest,
  void,
  PermitTransferFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.permit-transfer-above-limit',
    rule: { kind: 'permissions', allOf: [PAYMENTS_TRANSFER_PERMIT_ABOVE_LIMIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PermitTransferDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PermitTransferRequest,
  ): Promise<Result<void, PermitTransferFailure>> {
    const { deps } = this;
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      // Login as Seller: the reserved marker on the actor.
      (Object.hasOwn(actor, 'actingAs') && (actor as { actingAs?: unknown }).actingAs != null)
    ) {
      return err({ code: 'access.denied' });
    }
    const { instructionKey, sellerId, amount, reason, proofSubject } = input;
    // The key commission-payouts instructs a payout with is the payout's id.
    const payoutId = parseId<'Payout'>(instructionKey);
    if (
      !payoutId.ok ||
      typeof sellerId !== 'string' ||
      !parseId(sellerId).ok ||
      typeof amount?.amount !== 'bigint' ||
      !isTransferPermitReason(reason) ||
      typeof proofSubject !== 'string' ||
      proofSubject.slice(proofSubject.lastIndexOf(':') + 1) !== reason
    ) {
      return err({ code: 'validation.failed' });
    }

    let limit: bigint;
    try {
      const limits = deps.policy.transferLimits(market);
      if (limits === null) return err({ code: 'payments.unavailable' });
      if (amount.currency !== deps.policy.marketCurrency(market)) {
        return err({ code: 'payments.transfer.amount-out-of-range' });
      }
      limit = limits.maxTransferAmount.amount;
    } catch {
      return err({ code: 'payments.unavailable' });
    }
    if (amount.amount <= limit) return err({ code: 'payments.transfer.amount-out-of-range' });

    const proven = await deps.stepUp.check(context, PERMIT_STEP_UP_ACTION, proofSubject);
    if (!proven.ok) return proven;

    return deps.unitOfWork.run<void, PermitTransferFailure>(market, async () => {
      const account = await deps.accounts.find(market, sellerId);
      if (
        account === null ||
        account.accountRef === null ||
        account.externalAccountHmac === null ||
        !isReady(account.status)
      ) {
        return err({ code: 'payments.transfer.account-not-ready' });
      }
      const id = deps.ids.next<'TransferPermit'>();
      await deps.permits.insert(market, {
        id,
        instructionKey,
        sellerId,
        amountMinor: amount.amount,
        currency: amount.currency,
        limitMinor: limit,
        reason,
        accountRef: account.accountRef,
        externalAccountHmac: account.externalAccountHmac,
        grantedBy: actor.accountId,
        grantedAt: deps.clock.now(),
      });
      await deps.audit.record(
        context,
        TransferPermitGranted.entry(id, {
          after: { sellerId, payoutId: payoutId.value, amount, reason },
        }),
      );
      return ok(undefined);
    });
  }
}
