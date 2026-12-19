import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FooterDocument } from '../../domain/footer';

/** `draft`: a saved change buyers do not see yet; `published`: a version buyers see. */
export type FooterVersionKind = 'draft' | 'published';

/** One stored version of a Market's footer document. */
export interface FooterVersionRecord {
  readonly version: number;
  readonly kind: FooterVersionKind;
  /** Null when the stored JSON no longer passes the checks: never served. */
  readonly document: FooterDocument | null;
  /** The published version a restore copied into this draft; null otherwise. */
  readonly restoredFrom: number | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

/**
 * The footer history of one Market (`storefront.footer_versions`, insert-only). The newest row is
 * the working copy the admin page edits; the newest `published` row is what buyers see. Every
 * method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface FooterStore {
  /** The newest version, or null before the first admin change. */
  latest(market: MarketContext): Promise<FooterVersionRecord | null>;

  /** The newest published versions, newest first, at most `limit`. */
  published(market: MarketContext, limit: number): Promise<readonly FooterVersionRecord[]>;

  /** One version, or null. */
  find(market: MarketContext, version: number): Promise<FooterVersionRecord | null>;

  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: Omit<FooterVersionRecord, 'document'> & { readonly document: FooterDocument },
  ): Promise<boolean>;
}

export const FOOTER_STORE = Symbol('STOREFRONT_FOOTER_STORE');
