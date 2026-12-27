import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** Which two figures of the store credit books do not agree. */
export type CreditBookCheck =
  /** A wallet's balance and the sum of its postings. */
  | 'postings-vs-available'
  /** A wallet's balance and what is left of its lots. */
  | 'lots-vs-available'
  /** What a wallet says is held and its open holds. */
  | 'held-holds-vs-held'
  /** The Market's holds account and all open holds. */
  | 'holds-account-vs-held-holds'
  /** The legs of one journal, which must add up to zero. */
  | 'journal-unbalanced';

export interface CreditBookMismatch {
  readonly check: CreditBookCheck;
  /** The wallet account, or the journal of `journal-unbalanced`. Never a customer. */
  readonly subject: string;
  /** Minor units of {@link CreditBooksReport.currency}; may be below zero. */
  readonly expected: bigint;
  readonly actual: bigint;
}

export interface CreditBooksReport {
  /** Null in a Market without wallet settings. */
  readonly currency: string | null;
  /** At most 100. */
  readonly mismatches: readonly CreditBookMismatch[];
  readonly journalsRead: number;
  /** False when a part of the books was left unread, or could not be read. */
  readonly complete: boolean;
  /** Why it is not complete: there was too much, the deadline passed, or a read failed. */
  readonly stopped: 'too-many' | 'out-of-time' | 'unreadable' | null;
}

/**
 * The store credit books compared with themselves (accounting 1.4), for commission-payouts' nightly
 * money checks only. Rule `system`, not exposed over HTTP. It reads: nothing is corrected, and the
 * notice of `wallet.reconcile` stays that job's own.
 */
export interface WalletMoneyCheckFacade {
  /** No page of journals is read after `deadline`. */
  compareBooks(
    context: CallContext,
    request: { readonly deadline: Temporal.Instant },
  ): Promise<Result<CreditBooksReport, AccessDenied>>;
}

/** Nest token of the {@link WalletMoneyCheckFacade}, provided and exported by `WalletModule`. */
export const WALLET_MONEY_CHECK_FACADE = Symbol('WALLET_MONEY_CHECK_FACADE');
