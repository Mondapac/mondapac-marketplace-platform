import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The flag "Needs human review" on one name of a fixed list, for the words it had then. */
export interface FixedTextFlag {
  /** The `flagKey` that the owner of the list gives the entry (`category:<id>`, `value:<attribute>/<value>`). */
  readonly ref: string;
  /** Of the words that were flagged: other words have no flag. */
  readonly textHash: string;
}

/** `languages.fixed_text_flags`. Every method runs inside a unit of work and in its Market only. */
export interface FixedTextFlagRepository {
  list(market: MarketContext, language: string): Promise<readonly FixedTextFlag[]>;
  /** Writes the flags; a flag that the ref has already is replaced. */
  put(
    market: MarketContext,
    language: string,
    flags: readonly FixedTextFlag[],
    at: Temporal.Instant,
  ): Promise<void>;
  remove(market: MarketContext, language: string, refs: readonly string[]): Promise<void>;
}

export const FIXED_TEXT_FLAG_REPOSITORY = Symbol('FIXED_TEXT_FLAG_REPOSITORY');
