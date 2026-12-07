import 'server-only';
import { apiGet } from '../storefront/api.ts';
import { photoBase } from '../storefront/photo-source.ts';
import type { PhotoBase } from './review-photos.ts';
import {
  cardRatingsOf,
  productSummaryOf,
  type CardRating,
  reviewsPageOf,
  sellerRingsOf,
  type SellerRings,
  type ProductSummary,
  type ReviewsPage,
} from './reviews-model.ts';

// The product page's read of the reviews API (public routes, no session). While reviews are off
// the API answers `reviews.disabled` (404): the page then shows nothing of them. Any other fault
// also shows nothing: the product page never waits for, or fails on, its reviews.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface ProductReviews {
  readonly summary: ProductSummary;
  readonly page: ReviewsPage;
  /** Where the review photos load from (reviews v2 phase 6); null: no photos are shown. */
  readonly photoBase: PhotoBase | null;
}

export type PageRead =
  | { readonly kind: 'ok'; readonly page: ReviewsPage }
  /** Reviews are off for the Market, the id is not a product, or the API is not configured. */
  | { readonly kind: 'off' }
  | { readonly kind: 'throttled' }
  | { readonly kind: 'failed' };

/** One page of a product's published reviews, newest first. */
export async function loadReviewsPage(
  productId: string,
  options: {
    readonly stars?: number;
    readonly cursor?: string;
    readonly sort?: 'recent' | 'helpful';
    /** Only reviews carrying this quick tag (reviews v2 phase 3). */
    readonly tag?: string;
    /** Only reviews with a photo (reviews v2 phase 6). */
    readonly withPhotos?: boolean;
  } = {},
): Promise<PageRead> {
  if (!UUID.test(productId)) return { kind: 'off' };
  const query = new URLSearchParams();
  if (options.stars !== undefined) query.set('stars', String(options.stars));
  if (options.cursor !== undefined) query.set('cursor', options.cursor);
  if (options.sort === 'helpful') query.set('sort', 'helpful');
  if (options.tag !== undefined) query.set('tag', options.tag);
  if (options.withPhotos === true) query.set('photos', 'with');
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  const read = await apiGet<unknown>(
    `reviews/products/${encodeURIComponent(productId.toLowerCase())}${suffix}`,
  );
  if (read.kind === 'off') return { kind: 'off' };
  if (read.kind === 'failed') {
    if (read.status === 404) return { kind: 'off' };
    return read.status === 429 ? { kind: 'throttled' } : { kind: 'failed' };
  }
  const page = reviewsPageOf(read.body);
  return page === null ? { kind: 'failed' } : { kind: 'ok', page };
}

/**
 * The summary and the first page of a product's reviews; null when reviews are off (also `internal`
 * for a public read: the API answers `reviews.disabled`), on a fault, or when the API does not show
 * the summary of a product that has reviews. A product with no review yet still answers, with a
 * count of zero (the API marks it `shown: false`), so the page can invite a buyer who may write the
 * first one (phase 5b); it draws nothing else for it.
 */
export async function loadProductReviews(productId: string): Promise<ProductReviews | null> {
  if (!UUID.test(productId)) return null;
  const [summaryRead, page, base] = await Promise.all([
    apiGet<unknown>(`reviews/products/${encodeURIComponent(productId.toLowerCase())}/summary`),
    loadReviewsPage(productId),
    photoBase(),
  ]);
  if (summaryRead.kind !== 'ok' || page.kind !== 'ok') return null;
  const summary = productSummaryOf(summaryRead.body);
  if (summary === null || (!summary.shown && summary.count !== 0)) return null;
  return { summary, page: page.page, photoBase: base };
}

export type RatingsRead =
  | { readonly kind: 'ok'; readonly ratings: { readonly ratings: readonly CardRating[] } }
  | { readonly kind: 'off' }
  | { readonly kind: 'throttled' }
  | { readonly kind: 'failed' };

/** The stars of the products on a page of cards; a product without a review is left out. */
export async function loadCardRatings(ids: readonly string[]): Promise<RatingsRead> {
  if (ids.length === 0 || !ids.every((id) => UUID.test(id))) return { kind: 'off' };
  const read = await apiGet<unknown>(`reviews/product-ratings?ids=${ids.join(',')}`);
  if (read.kind === 'off') return { kind: 'off' };
  if (read.kind === 'failed') {
    if (read.status === 404) return { kind: 'off' };
    return read.status === 429 ? { kind: 'throttled' } : { kind: 'failed' };
  }
  const ratings = cardRatingsOf(read.body);
  return ratings === null ? { kind: 'failed' } : { kind: 'ok', ratings: { ratings } };
}

/**
 * The rings of a seller page, or null: reviews off, a seller under the Market minimum, or any
 * fault. The seller page never waits for, or fails on, its ratings.
 */
export async function loadSellerRings(sellerId: string): Promise<SellerRings | null> {
  if (!UUID.test(sellerId)) return null;
  const read = await apiGet<unknown>(
    `reviews/sellers/${encodeURIComponent(sellerId.toLowerCase())}/summary`,
  );
  return read.kind === 'ok' ? sellerRingsOf(read.body) : null;
}
