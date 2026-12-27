import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CommissionAnnouncement } from '../../../commission-payouts';
import type { NoticeRecord } from '../../domain/points-change-notice';

/** One moment of one change of the Market's commission. */
export type CommissionMomentKey = Pick<CommissionAnnouncement, 'versionId' | 'moment'>;

/** One seller's notice about it. */
export interface CommissionChangeNoticeKey extends CommissionMomentKey {
  readonly sellerId: Id<'Seller'>;
}

/**
 * Which sellers were told about a change of the Market's commission
 * (`notifications.commission_change_notices`): ids, counts and instants only. Every method runs in the
 * open unit of the use case, through the Market-scoped client.
 */
export interface CommissionChangeNoticeRepository {
  recordsOf(
    market: MarketContext,
    key: CommissionMomentKey,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, NoticeRecord>>;

  /**
   * Takes one attempt: the first writes the row, a later one counts from the `attempts` that was read.
   * True only for the caller that got it, so overlapping runs try once.
   */
  take(
    market: MarketContext,
    key: CommissionChangeNoticeKey,
    attempts: number,
    at: { readonly now: Temporal.Instant; readonly nextTryAt: Temporal.Instant },
  ): Promise<boolean>;

  markSent(
    market: MarketContext,
    key: CommissionChangeNoticeKey,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Deletes up to `limit` rows created before `cutoff`, oldest first; answers how many. */
  purgeCreatedBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    limit: number,
  ): Promise<number>;
}

export const COMMISSION_CHANGE_NOTICE_REPOSITORY = Symbol('COMMISSION_CHANGE_NOTICE_REPOSITORY');
