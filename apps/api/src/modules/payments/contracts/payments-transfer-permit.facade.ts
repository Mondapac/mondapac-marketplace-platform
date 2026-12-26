import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied, StepUpRefusal } from '../../../platform/authz';
import type { TransferPermitReason } from '../domain/transfer-permit';

export interface PermitTransferRequest {
  /** The key commission-payouts will instruct the transfer with. */
  readonly instructionKey: string;
  readonly sellerId: Id<'Seller'>;
  readonly amount: Money;
  /** What the admin checked. */
  readonly reason: TransferPermitReason;
  /**
   * What the admin's two-step code was given for: the subject of the approval of the payout, whose
   * last part is `reason`. The code is only checked here; the approval spends it.
   */
  readonly proofSubject: string;
}

export type PermitTransferFailure =
  | StepUpRefusal
  | { readonly code: 'validation.failed' }
  | { readonly code: 'payments.unavailable' }
  /** Not above the Market's limit, or not in its currency: there is nothing to permit. */
  | { readonly code: 'payments.transfer.amount-out-of-range' }
  | { readonly code: 'payments.transfer.account-not-ready' };

/**
 * What an admin who approves a payout asks of payments, in the admin's own name (accounting 0.4).
 * For commission-payouts only: it is the module that knows what was approved.
 */
export interface PaymentsTransferPermitFacade {
  /**
   * Permits one transfer above the Market's limit, to the payout account the seller has now.
   * Needs `payments.transfer.permit-above-limit`. Never inside a unit.
   */
  permitAboveLimit(
    context: CallContext,
    request: PermitTransferRequest,
  ): Promise<Result<void, PermitTransferFailure>>;

  /**
   * When the seller last changed the payout account; null when it is still the first one. Needs
   * `payments.connected-account.view`. Never inside a unit.
   */
  lastPayoutAccountChange(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<
      Temporal.Instant | null,
      | AccessDenied
      | { readonly code: 'validation.failed' }
      | { readonly code: 'payments.unavailable' }
    >
  >;
}

/** Nest token of the {@link PaymentsTransferPermitFacade}, exported by `PaymentsModule`. */
export const PAYMENTS_TRANSFER_PERMIT_FACADE = Symbol('PAYMENTS_TRANSFER_PERMIT_FACADE');
