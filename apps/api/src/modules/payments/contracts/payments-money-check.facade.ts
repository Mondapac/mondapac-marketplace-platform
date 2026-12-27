import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  MoneyCheckName,
  MoneyDifference,
  MoneyDifferenceKind,
  MoneySubjectType,
} from '../domain/money-check';

/** Why a check of a day has no answer. It says nothing about the money, so it is never "agrees". */
export type MoneyCheckNotRunReason =
  | 'no-key'
  | 'live-mode'
  | 'provider-unavailable'
  /** Our own books could not be read. */
  | 'books-unavailable'
  /** More movements in the day than one run may read. */
  | 'too-many'
  /** The deadline came first. */
  | 'out-of-time';

export type MoneyCheckAnswer =
  | {
      readonly state: 'done';
      /** Stripe objects and rows of ours that were compared. */
      readonly compared: number;
      readonly differences: readonly MoneyDifference[];
    }
  | { readonly state: 'not-run'; readonly reason: MoneyCheckNotRunReason };

export interface MoneyCheckDay {
  /** The checks that were asked for. */
  readonly checks: Readonly<Partial<Record<MoneyCheckName, MoneyCheckAnswer>>>;
  /** The instruction keys of ours whose transfers moved at Stripe in the window. */
  readonly movedTransferKeys: readonly string[];
  /** Transfers of ours (tr_) whose event never came; for {@link PaymentsMoneyCheckFacade.recordTransfers}. */
  readonly learnableTransfers: readonly string[];
}

export interface MoneyCheckDayRequest {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** At least one. */
  readonly checks: readonly MoneyCheckName[];
  /** No call to Stripe is started after it. */
  readonly deadline: Temporal.Instant;
}

/** An earlier difference, to be looked at again. */
export interface MoneySubject {
  readonly check: MoneyCheckName;
  readonly kind: MoneyDifferenceKind;
  readonly subjectType: MoneySubjectType;
  readonly subjectRef: string;
  readonly providerRef: string | null;
}

/** `unknown`: it could not be judged now (Stripe is silent, too early, or no time was left). */
export type MoneySubjectAnswer =
  | {
      readonly state: 'judged';
      readonly differences: readonly MoneyDifference[];
      /** As in {@link MoneyCheckDay.learnableTransfers}. */
      readonly learnableTransfer: string | null;
    }
  | { readonly state: 'unknown' };

export type MoneyCheckRequestFailure = AccessDenied | { readonly code: 'validation.failed' };

/** The most subjects or transfers one call names. */
export const MAX_MONEY_SUBJECTS = 100;

/**
 * The nightly comparison of our books with Stripe (accounting 1.3), for commission-payouts only: it
 * keeps the results, alerts an admin and holds payouts. Rule `system`, not exposed over HTTP, test
 * mode only. The two comparisons change nothing. One fact may be learned after them: a transfer of
 * ours that Stripe shows and whose event never arrived is recorded as the event would have done it,
 * by `recordTransfers`, which the caller asks for only once the difference is stored.
 */
export interface PaymentsMoneyCheckFacade {
  /** Every movement of the Stripe balance in `[from, to)` against our books, and back. */
  checkDay(
    context: CallContext,
    request: MoneyCheckDayRequest,
  ): Promise<Result<MoneyCheckDay, MoneyCheckRequestFailure>>;

  /** Each subject again, both sides read by id; one answer per subject, in the order asked. */
  lookAgain(
    context: CallContext,
    request: { readonly subjects: readonly MoneySubject[]; readonly deadline: Temporal.Instant },
  ): Promise<Result<readonly MoneySubjectAnswer[], MoneyCheckRequestFailure>>;

  /** Records transfers a comparison called learnable; each is read again and matched first. */
  recordTransfers(
    context: CallContext,
    request: { readonly transfers: readonly string[]; readonly deadline: Temporal.Instant },
  ): Promise<Result<{ readonly recorded: number }, MoneyCheckRequestFailure>>;
}

export const PAYMENTS_MONEY_CHECK_FACADE = Symbol('PAYMENTS_MONEY_CHECK_FACADE');
