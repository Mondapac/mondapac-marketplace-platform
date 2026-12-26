import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ReferralSide } from '../../domain/referral-terms';

/** The points one side of a rewarded referral was promised. */
export interface ReferralPointsRecord {
  readonly id: Id<'ReferralPoints'>;
  readonly referralId: Id<'Referral'>;
  readonly side: ReferralSide;
  readonly accountId: Id<'Account'>;
  readonly points: number;
  readonly createdAt: Temporal.Instant;
}

/** `promotions.referral_points`; never changed. */
export interface ReferralPointsRepository {
  /** `duplicate`: this side of the referral has its points already. */
  insert(market: MarketContext, record: ReferralPointsRecord): Promise<'inserted' | 'duplicate'>;
  /** What one side of a referral was given; null for none. */
  pointsOf(
    market: MarketContext,
    referralId: Id<'Referral'>,
    side: ReferralSide,
  ): Promise<number | null>;
  /** What a buyer earned with their invites, in all. */
  earnedByReferrer(market: MarketContext, accountId: Id<'Account'>): Promise<number>;
}

export const REFERRAL_POINTS_REPOSITORY = Symbol('PROMOTIONS_REFERRAL_POINTS_REPOSITORY');
