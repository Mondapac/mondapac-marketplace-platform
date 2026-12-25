import type { CallContext, ContentHash, Id, Temporal } from '@mondapac/shared-kernel';

/** The published version of a legal page. */
export interface LegalPageVersion {
  /** `storefront.page_versions`: a version that was published is never deleted. */
  readonly versionId: Id<'StorefrontPageVersion'>;
  /** The number the page shows beside "Last updated"; it only grows. */
  readonly versionNo: number;
  readonly publishedAt: Temporal.Instant;
  /** SHA-256 of the published content in canonical form. */
  readonly textHash: ContentHash;
}

/**
 * Which version of a legal page people read now. Null: none is published, so nobody may be asked
 * to accept it. Throws when it cannot be read: never answered as "none".
 */
export interface LegalPageVersions {
  publishedVersion(context: CallContext, pageKey: string): Promise<LegalPageVersion | null>;
}

/**
 * The binding of {@link LegalPageVersions}. Storefront owns the pages and imports sellers, which
 * asks legal for the acceptance, so legal cannot import storefront (a module cycle): storefront
 * registers itself here at start-up. Until it has, a read throws.
 */
export interface LegalPageVersionsRegistry extends LegalPageVersions {
  register(source: LegalPageVersions): void;
}

/** Nest token of the {@link LegalPageVersionsRegistry}, provided and exported by `LegalModule`. */
export const LEGAL_PAGE_VERSIONS = Symbol('LEGAL_PAGE_VERSIONS');
