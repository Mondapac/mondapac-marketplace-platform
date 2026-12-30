import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ApprovalReason } from '../../domain/admin-credit';
import type {
  RefundOutcome,
  SettlementKind,
  SettlementRejectReason,
  SettlementStatus,
  TakeBackReason,
} from '../../domain/credit-settlement';

/**
 * One settlement of all the credit a customer had left, as an admin asked for it
 * (`wallet.credit_settlement_requests`). A settlement that was carried out has the same id in
 * `wallet.credit_settlements`, which its journals name. A take-back of a given credit is one too
 * (`kind`): its amount is `promoMinor`, and its journal bears the key of `takeBackKeyOf`.
 */
export interface SettlementRequestRecord {
  readonly id: Id<'WalletCreditSettlement'>;
  readonly walletAccountId: Id<'WalletAccount'>;
  readonly customerAccountId: Id<'Account'>;
  readonly currency: string;
  readonly promoMinor: bigint;
  readonly refundMinor: bigint;
  readonly refundOutcome: RefundOutcome | null;
  readonly paymentReference: string | null;
  /** Null only for a take-back without one. */
  readonly ticketRef: string | null;
  readonly kind: SettlementKind;
  /**
   * The credit a take-back takes from: an admin's by its request, a promotion's by the journal of its
   * grant. Exactly one of the two, and why; all null for a settlement.
   */
  readonly creditRequestId: Id<'WalletCreditRequest'> | null;
  readonly grantJournalId: Id<'WalletJournal'> | null;
  readonly takeBackReason: TakeBackReason | null;
  readonly status: SettlementStatus;
  /** Null exactly when it was settled at once. */
  readonly approvalReason: ApprovalReason | null;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  /** The requesting admin's calendar day in the Market's time zone. */
  readonly localDay: string;
  readonly expiresAt: Temporal.Instant | null;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionReason: SettlementRejectReason | null;
  readonly idempotencyKey: string;
  readonly fingerprint: string;
}

/** What names the credit of a take-back: see {@link SettlementRequestRecord.creditRequestId}. */
export type TakeBackSource =
  | { readonly creditRequestId: Id<'WalletCreditRequest'>; readonly grantJournalId: null }
  | { readonly creditRequestId: null; readonly grantJournalId: Id<'WalletJournal'> };

export interface SettlementDecision {
  readonly status: 'approved' | 'rejected' | 'expired';
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant;
  readonly decisionReason: SettlementRejectReason | null;
}

/** What the customer is told of a settlement that was carried out. */
export type SettledCredit = Pick<
  SettlementRequestRecord,
  'id' | 'customerAccountId' | 'currency' | 'promoMinor' | 'refundMinor' | 'refundOutcome'
>;

/** Runs inside the caller's unit. The database checks at commit that rows and journals agree. */
export interface CreditSettlementRepository {
  findByKey(market: MarketContext, idempotencyKey: string): Promise<SettlementRequestRecord | null>;
  find(
    market: MarketContext,
    id: Id<'WalletCreditSettlement'>,
  ): Promise<SettlementRequestRecord | null>;
  /** The row, locked until the unit ends. */
  findForUpdate(
    market: MarketContext,
    id: Id<'WalletCreditSettlement'>,
  ): Promise<SettlementRequestRecord | null>;
  hasPending(market: MarketContext, walletAccountId: Id<'WalletAccount'>): Promise<boolean>;
  /** Whether a settlement that stands (not rejected or expired) names this payment; any case. */
  paymentReferenceUsed(market: MarketContext, paymentReference: string): Promise<boolean>;
  /** Both parts of what the admin settled, or asked to settle, that day. */
  countedOnDay(market: MarketContext, admin: Id<'Account'>, localDay: string): Promise<bigint>;
  /** What was taken back of this credit so far; a pending request does not count. */
  takenBack(market: MarketContext, source: TakeBackSource): Promise<bigint>;
  /** A new row: `settled` or `pending`. */
  create(market: MarketContext, request: SettlementRequestRecord): Promise<void>;
  /** Decides a pending row; false when it is no longer pending. */
  decide(
    market: MarketContext,
    id: Id<'WalletCreditSettlement'>,
    decision: SettlementDecision,
  ): Promise<boolean>;
  /** Requests that wait for a second admin and can still be decided, the oldest first. */
  waiting(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly SettlementRequestRecord[]>;
  duePending(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'WalletCreditSettlement'>[]>;
  /** Writes that it was carried out, before the settlement's journals, which name it. */
  addSettled(
    market: MarketContext,
    request: SettlementRequestRecord,
    settledAt: Temporal.Instant,
  ): Promise<void>;
  findSettled(
    market: MarketContext,
    id: Id<'WalletCreditSettlement'>,
  ): Promise<SettledCredit | null>;
  /** When the customer's credit was last settled; null when it never was. */
  lastSettledAt(market: MarketContext, customer: Id<'Account'>): Promise<Temporal.Instant | null>;
}

export const CREDIT_SETTLEMENT_REPOSITORY = Symbol('CREDIT_SETTLEMENT_REPOSITORY');
