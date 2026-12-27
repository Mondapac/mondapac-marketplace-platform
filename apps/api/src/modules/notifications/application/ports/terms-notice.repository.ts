import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { NoticeRecord } from '../../domain/points-change-notice';

/** One buyer's mail about one published version of the Terms of use. */
export interface TermsNoticeKey {
  readonly versionNo: number;
  readonly accountId: Id<'Account'>;
}

export interface TermsNoticeAttempt {
  readonly now: Temporal.Instant;
  readonly nextTryAt: Temporal.Instant;
  /** The day the mail names; the last attempt's stays, as proof of what the buyer was told. */
  readonly appliesFrom: Temporal.PlainDate;
}

/**
 * Who was told about a new version of the Terms of use (`notifications.terms_notices`): ids, counts
 * and instants only. Every method runs in the open unit of the use case, by the Market.
 */
export interface TermsNoticeRepository {
  recordsOf(
    market: MarketContext,
    versionNo: number,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, NoticeRecord>>;

  /**
   * Takes one attempt: the first writes the row, a later one counts from the `attempts` that was
   * read. True only for the caller that got it, so overlapping runs try once.
   */
  take(
    market: MarketContext,
    key: TermsNoticeKey,
    attempts: number,
    at: TermsNoticeAttempt,
  ): Promise<boolean>;

  markSent(market: MarketContext, key: TermsNoticeKey, at: Temporal.Instant): Promise<void>;
}

export const TERMS_NOTICE_REPOSITORY = Symbol('TERMS_NOTICE_REPOSITORY');
