import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RefundOutcome } from '../../domain/credit-settlement';

/** All the credit a customer had left, settled once (`wallet.credit_settlements`; insert-only). */
export interface CreditSettlementRecord {
  readonly id: Id<'WalletCreditSettlement'>;
  readonly walletAccountId: Id<'WalletAccount'>;
  readonly customerAccountId: Id<'Account'>;
  readonly currency: string;
  readonly promoMinor: bigint;
  readonly refundMinor: bigint;
  readonly refundOutcome: RefundOutcome | null;
  readonly paymentReference: string | null;
  readonly ticketRef: string;
  readonly settledBy: Id<'Account'>;
  readonly settledAt: Temporal.Instant;
  readonly idempotencyKey: string;
  readonly fingerprint: string;
}

/** Runs inside the caller's unit. The database checks at commit that the journals match the row. */
export interface CreditSettlementRepository {
  findByKey(market: MarketContext, idempotencyKey: string): Promise<CreditSettlementRecord | null>;
  /** Before the settlement's journals, which name it. */
  add(market: MarketContext, settlement: CreditSettlementRecord): Promise<void>;
}

export const CREDIT_SETTLEMENT_REPOSITORY = Symbol('CREDIT_SETTLEMENT_REPOSITORY');
