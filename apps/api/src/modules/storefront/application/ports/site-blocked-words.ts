import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The Market's blocked words that act on catalogue and shop texts (unified blocked words, phase
 * 5): the list the content filter refuses with. Site content (pages, popups, slides) is only
 * warned about, never refused (owner decision Q2). The words never leave the server.
 */
export interface SiteBlockedWords {
  termsFor(market: MarketContext): readonly string[];
}

export const SITE_BLOCKED_WORDS = Symbol('STOREFRONT_SITE_BLOCKED_WORDS');
