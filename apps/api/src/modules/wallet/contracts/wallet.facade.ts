import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ReturnReason } from '../domain/return-reasons';
import type { WalletStatus } from '../domain/wallet-status';

export type WalletFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The wallet is `off` in this Market (or has never been switched on). */
  | { readonly code: 'wallet.disabled' }
  /** Wind-down: no new grants and no new holds. */
  | { readonly code: 'wallet.paused' }
  /** Emergency: no grants, no new holds and no capture; release still works. */
  | { readonly code: 'wallet.frozen' }
  /** The Market has no wallet settings or the read failed: callers fail closed. */
  | { readonly code: 'wallet.unavailable' }
  /** The customer's wallet is frozen or closed. */
  | { readonly code: 'wallet.account-not-active' }
  | { readonly code: 'wallet.cap-exceeded' }
  | { readonly code: 'wallet.insufficient-funds' }
  | { readonly code: 'wallet.not-found' }
  /** The order already has a hold under another idempotency key. */
  | { readonly code: 'wallet.hold-exists' }
  /** Capture or release of a hold that is no longer `held`. */
  | { readonly code: 'wallet.hold-not-held' }
  /** Capture of a hold past its expiry; the sweep releases it. */
  | { readonly code: 'wallet.hold-expired' }
  /** A return of an order whose credit was never captured. */
  | { readonly code: 'wallet.hold-not-captured' }
  /** The returns of one order would give back more than its hold captured. */
  | { readonly code: 'wallet.return-exceeds' }
  /** The same idempotency key was used for a different request. */
  | { readonly code: 'idempotency.key-reused' };

/** What a customer wallet holds now, in the Market currency. */
export interface WalletBalance {
  readonly available: Money;
  readonly held: Money;
}

export interface GrantCreditRequest {
  readonly customerAccountId: Id<'Account'>;
  /** `promo` expires after the Market's promo months; `refund` never expires. */
  readonly source: 'promo' | 'refund';
  readonly amount: Money;
  /** A closed lower-case code, such as `welcome` or `order-refund`. */
  readonly reasonCode: string;
  readonly orderId?: Id<'Order'>;
  /** Same key and same request: the first result again. Same key, other request: refused. */
  readonly idempotencyKey: string;
}

export interface GrantCreditResult {
  readonly journalId: Id<'WalletJournal'>;
  readonly lotId: Id<'WalletLot'>;
  /** The balance right after the grant. */
  readonly balance: WalletBalance;
}

/**
 * Takes back promo credit a grant gave, up to `amount`, from what is left of that grant's lot
 * (customers phase 4c: a refund of a seller order whose cashback was credited). Credit already
 * spent or held is not taken back. System callers only.
 */
export interface ClawBackCreditRequest {
  readonly customerAccountId: Id<'Account'>;
  /** The journal of the promo grant whose credit is taken back. */
  readonly grantJournalId: Id<'WalletJournal'>;
  /** At most this much is taken back. */
  readonly amount: Money;
  /** A closed lower-case code, such as `cashback-refund`. */
  readonly reasonCode: string;
  readonly orderId?: Id<'Order'>;
  /** Same key and same request: the first result again. Same key, other request: refused. */
  readonly idempotencyKey: string;
}

export interface ClawBackCreditResult {
  /** The clawback journal; null when nothing was left to take back (no journal is written). */
  readonly journalId: Id<'WalletJournal'> | null;
  /** What was taken back: from zero to the amount asked for. */
  readonly clawedBack: Money;
  readonly balance: WalletBalance;
}

export interface PlaceHoldRequest {
  readonly customerAccountId: Id<'Account'>;
  readonly orderId: Id<'Order'>;
  readonly amount: Money;
  /** When an unsettled hold is released by the expiry job. */
  readonly expiresAt: Temporal.Instant;
  /**
   * True: take no promo credit, only credit from refunds. Ordering sets it when the buyer belongs to a
   * shop of the order: a shop never sells to itself with the platform's promo credit (R7).
   */
  readonly withoutPromo?: boolean;
  readonly idempotencyKey: string;
}

/**
 * As {@link PlaceHoldRequest}, for the calling customer's own wallet. The caller always says whether
 * promo credit may be taken, so that none forgets to ask.
 */
export type HoldOwnCreditRequest = Omit<PlaceHoldRequest, 'customerAccountId' | 'withoutPromo'> & {
  readonly withoutPromo: boolean;
};

/** As {@link SettleHoldRequest}, for the calling customer's own wallet. */
export type SettleOwnHoldRequest = Omit<SettleHoldRequest, 'customerAccountId'>;

/** What a customer could hold for an order now, and what their unfinished orders hold already. */
export interface SpendableCredit {
  readonly spendable: Money;
  /** The part of `spendable` that is not promo credit: all a hold `withoutPromo` can take. */
  readonly withoutPromo: Money;
  readonly held: Money;
}

/**
 * Why a customer's credit moved: `given` (promo credit), `refund` (an order refunded as credit),
 * `used` (an order took it), `returned` (that order was refunded or cancelled), `expired`,
 * `taken-back` (the order it came from was refunded) or `settled` (before the account is deleted).
 */
export type CreditMovementKind =
  'given' | 'refund' | 'used' | 'returned' | 'expired' | 'taken-back' | 'corrected' | 'settled';

export interface CreditMovement {
  readonly id: Id<'WalletJournal'>;
  readonly kind: CreditMovementKind;
  /** Signed: what came is positive, what left negative. In the Market's currency. */
  readonly amountMinor: bigint;
  readonly orderId: Id<'Order'> | null;
  readonly at: Temporal.Instant;
}

export interface CreditMovementsPage {
  readonly limit: number;
  /** Rows older than this instant, or of the same instant with a lower id; null for the newest. */
  readonly before: { readonly at: Temporal.Instant; readonly id: string } | null;
}

export interface HoldResult {
  readonly holdId: Id<'WalletHold'>;
  readonly journalId: Id<'WalletJournal'>;
  readonly amount: Money;
  readonly status: 'held' | 'captured' | 'released' | 'expired';
}

export interface SettleHoldRequest {
  readonly customerAccountId: Id<'Account'>;
  readonly orderId: Id<'Order'>;
  readonly idempotencyKey: string;
}

/**
 * Gives back credit an order spent: all or part of its captured hold (marketing 3.1a). System
 * callers only.
 */
export interface ReturnCreditRequest {
  readonly customerAccountId: Id<'Account'>;
  readonly orderId: Id<'Order'>;
  readonly amount: Money;
  readonly reasonCode: ReturnReason;
  /** Same key and same request: the first result again. Same key, other request: refused. */
  readonly idempotencyKey: string;
}

export interface ReturnCreditResult {
  readonly journalId: Id<'WalletJournal'>;
  /** What was given back in all: always the amount asked for. */
  readonly amount: Money;
  /** The part of `amount` whose credit had expired: it went to breakage, not to the customer. */
  readonly expired: Money;
  readonly balance: WalletBalance;
}

export interface WalletBalanceView extends WalletBalance {
  /** The wallet state of the Market, so a caller can tell a quiet wallet from a switched-off one. */
  readonly marketStatus: WalletStatus;
}

/**
 * What other modules call (system or internal callers only; there is no ordering wiring yet).
 * Each method takes the caller's `CallContext` unchanged and is not exposed over HTTP. Writes
 * answer `wallet.disabled` while the Market's wallet is off, and are refused in the states the
 * switch names (paused: no grant or hold; frozen: no grant, hold or capture). A hold already
 * placed can always be released, and captured credit can always be returned.
 */
export interface WalletFacade {
  grantCredit(
    context: CallContext,
    request: GrantCreditRequest,
  ): Promise<Result<GrantCreditResult, WalletFailure>>;

  /**
   * Takes back what is left of a promo grant, up to the amount (rule `system`). Works while the
   * wallet is active, paused or frozen: it only lowers what the platform owes.
   */
  clawBackCredit(
    context: CallContext,
    request: ClawBackCreditRequest,
  ): Promise<Result<ClawBackCreditResult, WalletFailure>>;

  placeHold(
    context: CallContext,
    request: PlaceHoldRequest,
  ): Promise<Result<HoldResult, WalletFailure>>;

  /**
   * Sets the calling customer's own credit aside for the order they are placing (rule
   * `own-resources`, customers only; the account is the session's). Refused in an acting-as session.
   */
  holdOwnCredit(
    context: CallContext,
    request: HoldOwnCreditRequest,
  ): Promise<Result<HoldResult, WalletFailure>>;

  /**
   * Gives the calling customer back what their own unpaid order holds; for checkout, once it
   * cancelled the order itself. Rule and refusals as {@link holdOwnCredit}.
   */
  releaseOwnCredit(
    context: CallContext,
    request: SettleOwnHoldRequest,
  ): Promise<Result<HoldResult, WalletFailure>>;

  /**
   * What the calling customer could hold for an order now; null when no hold is possible (the wallet
   * of the Market or of the customer is not active). Rule and refusals as {@link holdOwnCredit}.
   */
  ownSpendableCredit(context: CallContext): Promise<Result<SpendableCredit | null, WalletFailure>>;

  /**
   * Above how much credit within 24 hours the calling customer must have confirmed the spend lately
   * (marketing 3.1e): the number in force now. Rule `own-resources`, customers only. A failed read
   * throws or is refused: the caller takes no credit then.
   */
  ownSpendConfirmLimit(context: CallContext): Promise<Result<Money, WalletFailure>>;

  /**
   * What came to the calling customer's credit and what left it, newest first (marketing plan PR 3.9).
   * Rule and refusal of an acting-as session as {@link holdOwnCredit}; reads work in every state but
   * off (`wallet.disabled`). `limit` is 1 to 100. A row can be zero: credit given back after it expired.
   */
  ownCreditMovements(
    context: CallContext,
    page: CreditMovementsPage,
  ): Promise<Result<readonly CreditMovement[], WalletFailure>>;

  /**
   * The promo credit the calling customer's orders took in `[from, to)`, less what the refunds of those
   * orders gave back since. Credit from refunds is the customer's own money and is not in it. Rule and
   * refusals as {@link ownCreditMovements}.
   */
  ownPromoCreditSpent(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<Result<Money, WalletFailure>>;

  captureHold(
    context: CallContext,
    request: SettleHoldRequest,
  ): Promise<Result<HoldResult, WalletFailure>>;

  releaseHold(
    context: CallContext,
    request: SettleHoldRequest,
  ): Promise<Result<HoldResult, WalletFailure>>;

  /**
   * Gives back credit an order spent, into the lots it came from, never more in all than the
   * order's hold captured (rule `system`). Works in every state of the Market's wallet and on a
   * frozen customer wallet, and ignores the balance cap: the money is owed. A closed customer
   * wallet answers `wallet.account-not-active`.
   */
  returnCredit(
    context: CallContext,
    request: ReturnCreditRequest,
  ): Promise<Result<ReturnCreditResult, WalletFailure>>;

  /** A customer's balance. A wallet that was never granted credit holds zero. Reads work in every state. */
  balanceOf(
    context: CallContext,
    customerAccountId: Id<'Account'>,
  ): Promise<Result<WalletBalanceView, WalletFailure>>;

  /**
   * A customer's balance for an admin's deletion request for a buyer (customers package 5c). Rule
   * `own-resources`: a platform admin that is not acting as a seller, any other caller
   * `access.denied`; the calling use case holds the permission. Reads work in every state.
   */
  adminBalanceOf(
    context: CallContext,
    customerAccountId: Id<'Account'>,
  ): Promise<Result<WalletBalanceView, WalletFailure>>;

  /**
   * The calling customer's own balance (rule `own-resources`, customers only; the account is the
   * session's). For a customer's own request that needs a yes or no on the wallet, such as account
   * deletion. Reads work in every state.
   */
  ownBalanceOf(context: CallContext): Promise<Result<WalletBalanceView, WalletFailure>>;

  /**
   * The credit these customers (at most 500) can spend, for the admin Customers list and its export.
   * Rule `permissions [wallet.credit.view]`, a platform admin that is not acting as a seller, with
   * the caller's own context. `wallet.disabled` while the Market's wallet is off, as on the
   * customer page. A customer who was never granted credit holds zero.
   */
  adminCustomerCredits(
    context: CallContext,
    customerAccountIds: readonly Id<'Account'>[],
  ): Promise<Result<AdminCustomerCredits, WalletFailure>>;

  /**
   * The customers with credit to spend, at most `limit`, for the credit filter of that list. The
   * same rule and refusals as {@link adminCustomerCredits}.
   */
  adminCustomersWithCredit(
    context: CallContext,
    limit: number,
  ): Promise<Result<AdminCustomersWithCredit, WalletFailure>>;
}

export interface AdminCustomerCredits {
  readonly currency: string;
  /** Minor units a customer can spend now, by account: one entry for each customer asked for. */
  readonly availableMinor: ReadonlyMap<string, bigint>;
}

export interface AdminCustomersWithCredit {
  readonly customerAccountIds: readonly Id<'Account'>[];
  /** There are more than the limit asked for. */
  readonly more: boolean;
}

/** Nest token of the {@link WalletFacade}, provided by `WalletModule`. */
export const WALLET_FACADE = Symbol('WALLET_FACADE');
