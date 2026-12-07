import type { MarketContext } from '@mondapac/shared-kernel';
import type { BlockedWordArea } from '../../domain/blocked-words';

/**
 * The Market's live blocked words of one area (unified blocked words, phase 2), as this server's
 * snapshot holds them after checking the list version: a change committed anywhere counts at once.
 * Never fails: a store that cannot be read answers the last snapshot, or the Market file's list.
 */
export interface BlockedWordTerms {
  termsFor(market: MarketContext, area: BlockedWordArea): Promise<readonly string[]>;
  /** Reads the list again now (after a change this server committed). */
  refresh(market: MarketContext): Promise<void>;
}

export const BLOCKED_WORD_TERMS = Symbol('BLOCKED_WORD_TERMS');
