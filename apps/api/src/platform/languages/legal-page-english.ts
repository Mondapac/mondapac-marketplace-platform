import type { CallContext, ContentHash, Temporal } from '@mondapac/shared-kernel';

/** The English of a legal page that people read now. */
export interface LegalPageEnglish {
  readonly versionNo: number;
  readonly publishedAt: Temporal.Instant;
  /** Over the whole published content: words, links, pictures and order. */
  readonly textHash: ContentHash;
}

/**
 * The published legal pages, for the lawyer's sign-off of a language's publish gate (ADR-0068
 * decision 7). Null: none is published. Throws when it cannot be read, never answered as "none".
 * The page is public, so no permission is asked. Each call runs its own read-only unit of the
 * owner; it is never called inside another unit.
 */
export interface LegalPageEnglishSource {
  publishedVersion(context: CallContext, pageKey: string): Promise<LegalPageEnglish | null>;
}

/**
 * Where the owner is bound at start (`LanguagesGateBindingModule`). Until it is bound the gate's
 * legal-pages check is not done and no sign-off is taken (fail closed).
 */
export interface LegalPageEnglishRegistry {
  bind(source: LegalPageEnglishSource): void;
}

export const LEGAL_PAGE_ENGLISH = Symbol('LEGAL_PAGE_ENGLISH');
