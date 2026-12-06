import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The languages a buyer may keep on the profile: the Market's default, then every language the
 * Market has published (ADR-0057). Bound to the languages facade; an unreadable store answers the
 * default alone, so a buyer can always clear or keep the default.
 */
export interface BuyerLanguages {
  published(context: CallContext): Promise<readonly string[]>;
}

export const BUYER_LANGUAGES = Symbol('BUYER_LANGUAGES');
