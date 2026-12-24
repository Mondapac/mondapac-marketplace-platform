import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { StoreImageRef } from './store-image';

/**
 * What `sellers` holds in clear about a store with an approved revision and a held slug, for the
 * buyer site's store pages (slice 12, sellers design 7.1 `publishedStoreProfile`). Clear columns
 * only: no key is unwrapped, so no personal field (business name, phone, contact email, address
 * lines, postcode, identifier) can reach the answer (AC 25).
 */
export interface ApprovedStoreFacts {
  readonly sellerId: Id<'Seller'>;
  /** The held slug of the seller, never a retired one. */
  readonly slug: string;
  /** `public_store_name`: the approved revision's store name. */
  readonly name: string;
  /** The ServiceArea code of the approved revision's operating address (clear). */
  readonly serviceAreaCode: string;
  /**
   * The clear postcode of the approved revision's operating address; null for a revision written
   * before the column. The area is read from it live, so a newly defined area applies without
   * rewriting the immutable revision.
   */
  readonly operatingPostcode: string | null;
  /** The approved revision's IANA zone; the "selling since" year is read in it. */
  readonly operatingTimezone: string;
  /** When the seller's first revision was approved. */
  readonly firstApprovedAt: Temporal.Instant;
}

/**
 * A certification type the store holds a valid, platform-reviewed certificate of now, in the words
 * of the certification type. No certificate number, issuer, date or review state; nothing about a
 * product.
 */
export interface StoreCertificateLabel {
  readonly code: string;
  readonly name: string;
  /** The type's own description for buyers; `null` when it has none. */
  readonly description: string | null;
}

/**
 * One store as the public read answers it: an allow-list, nothing else (AC 25). `minimumOrder` is
 * `null` for "no minimum" and absent when it cannot be told (a stored currency that is not the
 * Market's): the buyer site then shows no minimum line rather than a wrong one.
 */
export interface PublishedStore {
  /**
   * The seller's id, so the buyer site can follow the store and read its follow gift. An opaque
   * uuid, not a personal field: a store the public cannot see now is never answered at all.
   */
  readonly sellerId: Id<'Seller'>;
  readonly slug: string;
  readonly name: string;
  readonly serviceAreaCode: string;
  /** The area's English display name (edited in admin, else configured); null if the code is unknown. */
  readonly serviceAreaName: string | null;
  /** The calendar year of the first approval, in the seller's own zone (ADR-0005). */
  readonly sellingSince: number;
  readonly minimumOrder?: Money | null;
  /**
   * The About text in the Market's default locale (slice 12 part 2): a store page only, `null`
   * when the store wrote none, plain text that is never HTML. Absent on the list.
   */
  readonly about?: string | null;
  /** The current logo (a store page and the list) and banner (a store page only); `null`: none. */
  readonly logo?: StoreImageRef | null;
  readonly banner?: StoreImageRef | null;
  /**
   * The store's certificate labels, on the store page only and only when asked for. `null`: they
   * could not be read now (never the same as none, an empty list).
   */
  readonly certifications?: readonly StoreCertificateLabel[] | null;
}

/**
 * The little a list of stores needs about each: the address, the public name and the current logo
 * (`null`: none). The same public fields as {@link PublishedStore}, for a store the public can see
 * now only; nothing personal.
 */
export interface PublishedStoreCard {
  readonly slug: string;
  readonly name: string;
  readonly logo: StoreImageRef | null;
}

/**
 * One store of the public store directory (storefront sellers page filters, phase 1): the list's
 * public fields and logo, when the seller was first approved (for "new store" and the Newest
 * order) and the ids of its business activities, main first (catalog owns their names). Nothing
 * personal: the same allow-list as {@link PublishedStore} (AC 25).
 */
export interface PublishedStoreDirectoryEntry extends PublishedStore {
  readonly logo: StoreImageRef | null;
  readonly firstApprovedAt: Temporal.Instant;
  readonly activityIds: readonly Id<'BusinessActivity'>[];
}

/** The orders of the public store list. */
export const PUBLISHED_STORE_SORTS = ['name', 'newest'] as const;
export type PublishedStoreSort = (typeof PUBLISHED_STORE_SORTS)[number];

/** The year of the first approval in the seller's zone; the UTC year when the zone is not valid. */
export function sellingSinceOf(facts: ApprovedStoreFacts): number {
  try {
    return facts.firstApprovedAt.toZonedDateTimeISO(facts.operatingTimezone).year;
  } catch {
    return facts.firstApprovedAt.toZonedDateTimeISO('UTC').year;
  }
}

const byName = new Intl.Collator('und', { sensitivity: 'base', numeric: true });

/**
 * Sorts stores for the list: `name` by the name (locale-neutral, case and accent folded), then
 * slug; `newest` by first approval, latest first, then slug. The slug is unique in the Market, so
 * the order is total and pages are stable.
 */
export function sortStores(
  stores: readonly ApprovedStoreFacts[],
  sort: PublishedStoreSort,
): ApprovedStoreFacts[] {
  const bySlug = (a: ApprovedStoreFacts, b: ApprovedStoreFacts): number =>
    a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  return [...stores].sort((a, b) => {
    if (sort === 'newest') {
      const order = b.firstApprovedAt.epochMilliseconds - a.firstApprovedAt.epochMilliseconds;
      return order !== 0 ? Math.sign(order) : bySlug(a, b);
    }
    return byName.compare(a.name, b.name) || bySlug(a, b);
  });
}
