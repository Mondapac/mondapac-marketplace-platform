import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The fields the writer can suggest for (data design 3.25 `field_id`). */
export type SuggestedField = 'description';

/** What is kept of one issued text: fingerprints only, never the text (catalog design 13.1 R12). */
export interface SuggestionFingerprint {
  /** SHA-256 of the whole text, white space folded (32 bytes). */
  readonly whole: Uint8Array;
  /** SHA-256 of each sentence long enough to count (32 bytes each, at most 100). */
  readonly sentences: readonly Uint8Array[];
}

export interface IssuedSuggestion {
  readonly id: Id<'AiListingSuggestion'>;
  readonly productId: Id<'Product'>;
  readonly field: SuggestedField;
  readonly fingerprint: SuggestionFingerprint;
  readonly promptVersion: string;
  readonly createdAt: Temporal.Instant;
}

/**
 * The store of texts the AI writer issued (AIS-03; catalog design 13.1 "Provenance (R6)", data
 * design 3.25). Every method runs in the open unit of the caller, through the Market-scoped client.
 * Insert-only.
 */
export interface AiListingSuggestionRepository {
  add(market: MarketContext, suggestion: IssuedSuggestion): Promise<void>;

  /** The fingerprints issued for the product's field, newest first, at most `limit`. */
  forProduct(
    market: MarketContext,
    productId: Id<'Product'>,
    field: SuggestedField,
    limit: number,
  ): Promise<readonly SuggestionFingerprint[]>;
}

export const AI_LISTING_SUGGESTION_REPOSITORY = Symbol('CATALOG_AI_LISTING_SUGGESTION_REPOSITORY');
