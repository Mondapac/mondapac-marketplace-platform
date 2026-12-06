// The content filter (owner decision, 6 Nov 2026): free text that the public reads or hears,
// such as descriptions and the alt text of an image (screen readers read it aloud), is refused
// when it holds a term from the Market's list. Pure functions of the text and the list; the text
// itself is never logged, audited or put in an error: only the field path leaves this file.
// Reviews use the same matcher but hold a review for a human on a hit; this filter refuses.

import { holdsBlockedTerm } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../market-config/market-registry';
import type { LiveBlockedWords } from './live-blocked-words';

// The matching itself is the shared kernel's (one matcher for every blocked-words list, unified
// blocked words phase 1): whole words or phrases, Persian and Arabic letter forms, marks and
// joiners unified, look-alike letters and simple disguises such as f*ck caught.
export { holdsBlockedTerm };

/** The paths of the fields whose text holds a term, in the order given. */
export function blockedFields(
  fields: Readonly<Record<string, string | null | undefined>>,
  terms: readonly string[],
): readonly string[] {
  return Object.entries(fields)
    .filter(([, text]) => typeof text === 'string' && holdsBlockedTerm(text, terms))
    .map(([path]) => path);
}

/** The stable code a refused field carries in a validation answer. */
export const BLOCKED_TERM_CODE = 'blocked-term';

/**
 * The Market's content filter. With the live list (unified blocked words, phase 2): the words of
 * every category whose action in catalogue and shop texts is `refuse` or `hold` (no review queue
 * there, so hold refuses: owner decision Q5), any language. Without it (a unit test), the Market
 * config's `contentFilter.blockedTerms`; a Market without the section has an empty list.
 */
export class ContentFilter {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly live?: LiveBlockedWords,
  ) {}

  termsOf(market: MarketContext): readonly string[] {
    if (this.live !== undefined) return this.live.terms(market, 'catalogue');
    return this.markets.get(market.marketId).contentFilter?.blockedTerms ?? [];
  }

  /** True when the text holds a term of the Market's list. */
  isBlocked(market: MarketContext, text: string): boolean {
    return holdsBlockedTerm(text, this.termsOf(market));
  }

  /** The fields (by path) to refuse, as validation problems. Empty when all are clean. */
  problems(
    market: MarketContext,
    fields: Readonly<Record<string, string | null | undefined>>,
  ): readonly { readonly path: string; readonly code: string }[] {
    return blockedFields(fields, this.termsOf(market)).map((path) => ({
      path,
      code: BLOCKED_TERM_CODE,
    }));
  }
}
