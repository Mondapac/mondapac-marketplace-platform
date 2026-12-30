import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type { TaxRegistrationPeriod } from '../../domain/tax-registration';
import type { TaxReport, TaxReportClosing } from '../../domain/tax-report';
import type { TaxRegistrationStanding } from '../../domain/tax-registration-standing';
import type { SellerKeyDestroyed } from './seller-file-cipher';
import type { Result } from '@mondapac/shared-kernel';
import type { TaxChangeKind } from '../../domain/tax-registration-change';

/** An encrypted reason; only the cipher makes one. */
export type SealedTaxReason = string & { readonly __sealedTaxReason: true };

/** What an admin prepared; the two-step code covers exactly this row (ADR-0073 decision 10.1). */
export interface TaxRegistrationDraft {
  readonly id: Id<'TaxRegistrationChange'>;
  readonly sellerId: Id<'Seller'>;
  readonly kind: TaxChangeKind;
  readonly targetPeriodId: Id<'TaxRegistrationPeriod'> | null;
  readonly registered: boolean;
  readonly effectiveFromLocal: Temporal.PlainDate | null;
  readonly zone: string;
  readonly profileVersion: number;
  readonly identifierIndex: IdentifierIndexKey | null;
  /** The register's side as the admin saw it: the standing's version (0: none) and the last check. */
  readonly standingVersion: number;
  readonly registerCheckedAt: Temporal.Instant | null;
  readonly ordersAffected: number;
  readonly reason: SealedTaxReason;
  readonly evidenceIds: readonly Id<'TaxEvidenceFile'>[];
  readonly accountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

/** An applied draft: never updated or deleted. */
export interface TaxRegistrationChange {
  readonly id: Id<'TaxRegistrationChange'>;
  readonly sellerId: Id<'Seller'>;
  readonly kind: TaxChangeKind;
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly replacedPeriodId: Id<'TaxRegistrationPeriod'> | null;
  readonly registered: boolean;
  readonly ordersAffected: number;
  readonly reason: SealedTaxReason;
  readonly accountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

/** A corrected period as the history shows it. */
export type ReplacedTaxPeriod = TaxRegistrationPeriod & {
  readonly replacedAt: Temporal.Instant;
  readonly replacedBy: Id<'TaxRegistrationPeriod'>;
};

/** The approved sellers of a Market and how many of them have no settled tax answer. */
export interface TaxReadiness {
  readonly approved: number;
  /** The register says something else, and nobody settled it. */
  readonly differs: number;
  /** Never settled by the register or an admin, or no answer is in force at all. */
  readonly notChecked: number;
  /**
   * Closed for buying where the gate is enforced, whether or not it is (ADR-0073 decision 3), for each
   * answer to what an overdue difference does: an admin sees both before the rule changes.
   */
  readonly closedWhen: { readonly warn: number; readonly close: number };
}

/**
 * Standings, drafts and changes of a seller's tax registration (tax section PR 0.5). Every method
 * runs in the open unit; a seller of another Market has nothing here.
 */
export interface TaxRegistrationStore {
  standing(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    periodId: Id<'TaxRegistrationPeriod'>,
  ): Promise<TaxRegistrationStanding | null>;
  /** Writes the standing over the version before it; false when another unit was first. */
  saveStanding(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    standing: TaxRegistrationStanding,
  ): Promise<boolean>;

  /** The approved sellers by where the answer in force stands for the number they have now. */
  readiness(
    market: MarketContext,
    now: Temporal.Instant,
    unregisteredMaySell: boolean,
  ): Promise<TaxReadiness>;

  addDraft(market: MarketContext, draft: TaxRegistrationDraft): Promise<void>;
  /** The account's own draft for this seller. */
  draft(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'TaxRegistrationChange'>,
    accountId: Id<'Account'>,
  ): Promise<TaxRegistrationDraft | null>;
  /** False when another unit used it first. */
  deleteDraft(market: MarketContext, id: Id<'TaxRegistrationChange'>): Promise<boolean>;
  purgeDrafts(market: MarketContext, before: Temporal.Instant): Promise<number>;

  addChange(market: MarketContext, change: TaxRegistrationChange): Promise<void>;
  /** Newest first. */
  changes(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly TaxRegistrationChange[]>;
  /** The corrected periods, newest correction first. */
  replacedPeriods(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly ReplacedTaxPeriod[]>;

  /** An open report; a second open one of the seller throws (unique). */
  addReport(market: MarketContext, report: TaxReport): Promise<void>;
  /** The seller's newest report, open or closed; an open one is always the newest. */
  latestReport(market: MarketContext, sellerId: Id<'Seller'>): Promise<TaxReport | null>;
  /** The newest report the register agreed with, whatever the seller reported afterwards. */
  latestMatchedReport(market: MarketContext, sellerId: Id<'Seller'>): Promise<TaxReport | null>;
  /** How many reports the seller made after `since`. */
  reportsSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Closes the open report at the version that was read; false when another unit was first. */
  closeReport(
    market: MarketContext,
    report: Pick<TaxReport, 'id' | 'sellerId' | 'version'>,
    closing: TaxReportClosing,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

/** Seals the reason of a change under the seller's own key. */
export interface TaxReasonCipher {
  seal(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reason: string,
  ): Promise<Result<SealedTaxReason, SellerKeyDestroyed>>;
  open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sealed: SealedTaxReason,
  ): Promise<Result<string, SellerKeyDestroyed>>;
}

export const TAX_REGISTRATION_STORE = Symbol('TAX_REGISTRATION_STORE');
export const TAX_REASON_CIPHER = Symbol('TAX_REASON_CIPHER');
