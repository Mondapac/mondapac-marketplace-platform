import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ReferralTermsRecord } from '../../domain/referral-terms';

/** The published versions of the buyer referral reward (`promotions.referral_terms`); never changed. */
export interface ReferralTermsRepository {
  /** The newest version; null while nothing was ever published in the Market. */
  latest(market: MarketContext): Promise<ReferralTermsRecord | null>;
  findMany(
    market: MarketContext,
    ids: readonly Id<'ReferralTerms'>[],
  ): Promise<readonly ReferralTermsRecord[]>;
  /** The versions below `before` (all of them when null), newest first. */
  list(
    market: MarketContext,
    before: number | null,
    limit: number,
  ): Promise<readonly ReferralTermsRecord[]>;
  /** `duplicate`: somebody published this version number first. */
  insert(market: MarketContext, record: ReferralTermsRecord): Promise<'inserted' | 'duplicate'>;
}

export const REFERRAL_TERMS_REPOSITORY = Symbol('PROMOTIONS_REFERRAL_TERMS_REPOSITORY');
