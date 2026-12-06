// What the buyer pages know of the reviews API (reviews package 1; docs/modules/reviews/notes.md).
// Every body is read field by field: an answer that does not have the shape is "no answer", never
// a half-shown review. Pure, for the server page, the browser calls and the tests.

import { intlLocale } from '../i18n/locale.ts';

type Json = Readonly<Record<string, unknown>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const INSTANT = /^\d{4}-\d{2}-\d{2}T/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const uuid = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
const instant = (value: unknown): string | null =>
  typeof value === 'string' && INSTANT.test(value) ? value : null;
const day = (value: unknown): string | null =>
  typeof value === 'string' && DAY.test(value) ? value : null;
const stars = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
const orNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The star counts of a product, 1 to 5, and the average. */
export interface ProductSummary {
  readonly count: number;
  /** Hundredths of a star (433 is 4.33); null without a review. */
  readonly averageTimes100: number | null;
  /** Reviews of 1, 2, 3, 4 and 5 stars. */
  readonly histogram: readonly [number, number, number, number, number];
  readonly shown: boolean;
  /**
   * The reasons a signed-in buyer may report a review for (reviews v2 phase 3); empty: no Report
   * button. Only codes this site has words for are kept.
   */
  readonly reportReasons: readonly ReportReason[];
  /**
   * How many published reviews carry each quick tag (reviews v2 phase 3), in the list's order;
   * empty while quick tags are off. Only tags this site has words for are kept.
   */
  readonly tagCounts: readonly { readonly tag: QuickTag; readonly count: number }[];
  /**
   * Photos (reviews v2 phase 6): how many the review form takes per review (0: none), how many
   * published reviews carry one (the "With photos" filter) and the newest photos for the strip.
   * All empty while the Market has photos off, or from an older API.
   */
  readonly photos: ProductPhotos;
}

/** One photo of a review: its public id and the pixel size of its large rendition. */
export interface ReviewPhoto {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

/** A photo of the product page's strip, with the review it belongs to. */
export interface StripPhoto extends ReviewPhoto {
  readonly reviewId: string;
}

export interface ProductPhotos {
  readonly uploads: number;
  readonly reviewsWithPhotos: number;
  readonly strip: readonly StripPhoto[];
}

export const NO_PHOTOS: ProductPhotos = { uploads: 0, reviewsWithPhotos: 0, strip: [] };

/** The most photos one review carries, and the most the strip shows (the API's limits). */
export const MAX_REVIEW_PHOTOS = 3;
export const MAX_STRIP_PHOTOS = 12;
const MAX_SIDE = 12_000;

const wholeOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const side = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_SIDE;

function photoOf(value: unknown): ReviewPhoto | null {
  if (!isRecord(value)) return null;
  const id = uuid(value.id);
  if (id === null || !side(value.width) || !side(value.height)) return null;
  return { id, width: value.width, height: value.height };
}

/** The photos of a review: valid ones only, no repeats, at most three; absent is none. */
export function photosOf(value: unknown): ReviewPhoto[] {
  if (!Array.isArray(value)) return [];
  const photos: ReviewPhoto[] = [];
  for (const item of value) {
    const photo = photoOf(item);
    if (photo !== null && !photos.some((p) => p.id === photo.id)) photos.push(photo);
    if (photos.length === MAX_REVIEW_PHOTOS) break;
  }
  return photos;
}

function productPhotosOf(value: unknown): ProductPhotos {
  if (!isRecord(value)) return NO_PHOTOS;
  const uploads = wholeOf(value.uploads);
  const reviewsWithPhotos = wholeOf(value.reviewsWithPhotos);
  if (uploads === null || reviewsWithPhotos === null) return NO_PHOTOS;
  const strip: StripPhoto[] = [];
  if (Array.isArray(value.strip)) {
    for (const item of value.strip) {
      const photo = photoOf(item);
      const reviewId = isRecord(item) ? uuid(item.reviewId) : null;
      if (photo === null || reviewId === null || strip.some((p) => p.id === photo.id)) continue;
      strip.push({ ...photo, reviewId });
      if (strip.length === MAX_STRIP_PHOTOS) break;
    }
  }
  return { uploads: Math.min(uploads, MAX_REVIEW_PHOTOS), reviewsWithPhotos, strip };
}

/** The grocery quick tags this site has words for (the API's closed list, in its order). */
export const QUICK_TAGS = [
  'fresh',
  'well-packed',
  'arrived-cold',
  'good-value',
  'would-buy-again',
  'short-dated',
  'damaged',
  'not-fresh',
] as const;
export type QuickTag = (typeof QUICK_TAGS)[number];
const isQuickTag = (value: unknown): value is QuickTag =>
  typeof value === 'string' && (QUICK_TAGS as readonly string[]).includes(value);
/** The known tags of a list, in the list's order, each once; anything else is dropped. */
export const quickTagsOf = (value: unknown): QuickTag[] =>
  Array.isArray(value) ? QUICK_TAGS.filter((tag) => value.includes(tag)) : [];

/** The buyer's report reasons this site knows (the API's closed list). */
export const REPORT_REASONS = ['personal-information', 'abusive', 'irrelevant', 'fake'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function productSummaryOf(body: unknown): ProductSummary | null {
  if (!isRecord(body)) return null;
  const { count, averageTimes100, histogram, shown, reportReasons, tagCounts, photos } = body;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return null;
  if (typeof shown !== 'boolean') return null;
  if (!Array.isArray(histogram) || histogram.length !== 5) return null;
  if (!histogram.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) {
    return null;
  }
  const average =
    typeof averageTimes100 === 'number' && Number.isFinite(averageTimes100)
      ? averageTimes100
      : null;
  return {
    count,
    averageTimes100: average,
    histogram: histogram as unknown as ProductSummary['histogram'],
    shown,
    // An older API sends none: no Report button.
    reportReasons: Array.isArray(reportReasons)
      ? REPORT_REASONS.filter((reason) => reportReasons.includes(reason))
      : [],
    tagCounts: tagCountsOf(tagCounts),
    photos: productPhotosOf(photos),
  };
}

function tagCountsOf(value: unknown): ProductSummary['tagCounts'] {
  if (!Array.isArray(value)) return [];
  const found = new Map<QuickTag, number>();
  for (const item of value) {
    if (!isRecord(item) || !isQuickTag(item.tag)) continue;
    const { count } = item;
    if (typeof count === 'number' && Number.isSafeInteger(count) && count > 0) {
      found.set(item.tag, count);
    }
  }
  return QUICK_TAGS.flatMap((tag) => {
    const count = found.get(tag);
    return count === undefined ? [] : [{ tag, count }];
  });
}

/** The name line of a published review's author; a name is shown only when the API sent one. */
export type ReviewAuthor =
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'verified-buyer' }
  | { readonly kind: 'former-customer' };

export interface PublicReview {
  readonly id: string;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly author: ReviewAuthor;
  readonly offerId: string;
  readonly sellerId: string;
  /** The UTC day (ISO date). */
  readonly publishedOn: string;
  readonly editedOn: string | null;
  /** How many buyers marked the review helpful. */
  readonly helpfulCount: number;
  /** The shop's one public reply, if it wrote one. */
  readonly reply: PublicReply | null;
  /** The quick tags the buyer tapped (reviews v2 phase 3). */
  readonly tags: readonly QuickTag[];
  /** The buyer's photos (reviews v2 phase 6); empty while the Market has photos off. */
  readonly photos: readonly ReviewPhoto[];
}

/** The shop's reply under a review: the day only, like the review. */
export interface PublicReply {
  readonly sellerId: string;
  readonly body: string;
  readonly repliedOn: string;
  readonly editedOn: string | null;
}

export interface ReviewsPage {
  readonly reviews: readonly PublicReview[];
  readonly nextCursor: string | null;
}

function authorOf(value: unknown): ReviewAuthor | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'named') {
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    // A "named" review without a usable name reads as the safe default, never as an empty name.
    return name === '' || name.length > 80 ? { kind: 'verified-buyer' } : { kind: 'named', name };
  }
  if (value.kind === 'verified-buyer' || value.kind === 'former-customer') {
    return { kind: value.kind };
  }
  return null;
}

function replyOf(value: unknown): PublicReply | null | undefined {
  // `undefined`: present but malformed (the whole page is then "no answer"); `null`: no reply.
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return undefined;
  const sellerId = uuid(value.sellerId);
  const repliedOn = day(value.repliedOn);
  if (sellerId === null || repliedOn === null) return undefined;
  if (typeof value.body !== 'string' || value.body.trim() === '') return undefined;
  return { sellerId, body: value.body, repliedOn, editedOn: day(value.editedOn) };
}

export function reviewsPageOf(body: unknown): ReviewsPage | null {
  if (!isRecord(body) || !Array.isArray(body.reviews)) return null;
  const reviews: PublicReview[] = [];
  for (const item of body.reviews) {
    if (!isRecord(item) || !isRecord(item.boughtFrom)) return null;
    const id = uuid(item.id);
    const rating = stars(item.rating);
    const author = authorOf(item.author);
    const offerId = uuid(item.boughtFrom.offerId);
    const sellerId = uuid(item.boughtFrom.sellerId);
    const publishedOn = day(item.publishedOn);
    if (id === null || rating === null || author === null) return null;
    if (offerId === null || sellerId === null || publishedOn === null) return null;
    const reply = replyOf(item.reply);
    const helpfulCount = item.helpfulCount;
    if (reply === undefined) return null;
    if (typeof helpfulCount !== 'number' || !Number.isSafeInteger(helpfulCount)) return null;
    if (helpfulCount < 0) return null;
    reviews.push({
      id,
      rating,
      title: orNull(item.title),
      body: orNull(item.body),
      author,
      offerId,
      sellerId,
      publishedOn,
      editedOn: day(item.editedOn),
      helpfulCount,
      reply,
      tags: quickTagsOf(item.tags),
      photos: photosOf(item.photos),
    });
  }
  const next = body.nextCursor;
  if (next !== null && uuid(next) === null) return null;
  return { reviews, nextCursor: next === null ? null : (next as string) };
}

/**
 * A page in the API's own shape again, for the site's `/api/product-reviews` route: the browser
 * reads it with {@link reviewsPageOf}, so what the server checked crosses unchanged.
 */
export function reviewsPageBody(page: ReviewsPage): Record<string, unknown> {
  return {
    reviews: page.reviews.map((review) => ({
      id: review.id,
      rating: review.rating,
      title: review.title,
      body: review.body,
      author: review.author,
      boughtFrom: { offerId: review.offerId, sellerId: review.sellerId },
      publishedOn: review.publishedOn,
      editedOn: review.editedOn,
      helpfulCount: review.helpfulCount,
      reply: review.reply,
      tags: review.tags,
      photos: review.photos,
    })),
    nextCursor: page.nextCursor,
  };
}

/** The reason codes a moderator can give for hiding or removing a review (the API's closed lists). */
export const HIDDEN_REASONS: readonly string[] = [
  'personal-information',
  'abusive',
  'irrelevant',
  'not-a-purchase',
  'extortion',
  'incentivised',
  'spam',
  'other',
  'illegal',
  'defamatory',
];

/** The star average and count of one product on a card. */
export interface CardRating {
  readonly productId: string;
  readonly count: number;
  /** Hundredths of a star (433 is 4.33). */
  readonly averageTimes100: number;
}

export function cardRatingsOf(body: unknown): readonly CardRating[] | null {
  if (!isRecord(body) || !Array.isArray(body.ratings)) return null;
  const ratings: CardRating[] = [];
  for (const item of body.ratings) {
    if (!isRecord(item)) return null;
    const productId = uuid(item.productId);
    const { count, averageTimes100 } = item;
    if (productId === null) return null;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return null;
    if (typeof averageTimes100 !== 'number' || averageTimes100 < 100 || averageTimes100 > 500) {
      return null;
    }
    ratings.push({ productId, count, averageTimes100 });
  }
  return ratings;
}

/** The three rings of a seller page, whole percents, from the public seller summary. */
export interface SellerRings {
  readonly satisfaction: number;
  readonly onTime: number;
  readonly asDescribed: number;
  /** Rated seller orders. */
  readonly count: number;
}

/**
 * The rings from `GET reviews/sellers/:id/summary`, or null: below the Market minimum the API
 * sends the count only, and a share an admin switched off is null; either way no ring set shows.
 * "On time" is the share of orders that arrived OK (the API's `arrivedOkBps`).
 */
export function sellerRingsOf(body: unknown): SellerRings | null {
  if (!isRecord(body) || body.meetsMinimum !== true) return null;
  const { count, satisfiedBps, asDescribedBps, arrivedOkBps } = body;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return null;
  const percent = (bps: unknown): number | null =>
    typeof bps === 'number' && Number.isFinite(bps) && bps >= 0 && bps <= 10_000
      ? Math.round(bps / 100)
      : null;
  const satisfaction = percent(satisfiedBps);
  const asDescribed = percent(asDescribedBps);
  const onTime = percent(arrivedOkBps);
  if (satisfaction === null || asDescribed === null || onTime === null) return null;
  return { satisfaction, onTime, asDescribed, count };
}

export type OwnReviewStatus = 'published' | 'held' | 'hidden' | 'removed' | 'deleted-by-author';
const OWN_STATUSES: readonly string[] = [
  'published',
  'held',
  'hidden',
  'removed',
  'deleted-by-author',
];

/** A review the buyer wrote, as the buyer sees it. */
export interface OwnReview {
  readonly id: string;
  readonly productId: string;
  readonly offerId: string;
  readonly sellerId: string;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly anonymous: boolean;
  readonly status: OwnReviewStatus;
  readonly editableUntil: string;
  /** Why a moderator hid or removed it (a code the page words), or null. */
  readonly hiddenReason: string | null;
  /** The quick tags the buyer tapped (reviews v2 phase 3). */
  readonly tags: readonly QuickTag[];
  /** The buyer's photos, in every status of the review (reviews v2 phase 6). */
  readonly photos: readonly ReviewPhoto[];
}

export function ownReviewOf(value: unknown): OwnReview | null {
  if (!isRecord(value)) return null;
  const id = uuid(value.id);
  const productId = uuid(value.productId);
  const offerId = uuid(value.offerId);
  const sellerId = uuid(value.sellerId);
  const rating = stars(value.rating);
  const until = instant(value.editableUntil);
  const status = typeof value.status === 'string' ? value.status : '';
  if (id === null || productId === null || offerId === null || sellerId === null) return null;
  if (rating === null || until === null || !OWN_STATUSES.includes(status)) return null;
  if (typeof value.anonymous !== 'boolean') return null;
  return {
    id,
    productId,
    offerId,
    sellerId,
    rating,
    title: orNull(value.title),
    body: orNull(value.body),
    anonymous: value.anonymous,
    status: status as OwnReviewStatus,
    editableUntil: until,
    hiddenReason:
      typeof value.hiddenReason === 'string' && HIDDEN_REASONS.includes(value.hiddenReason)
        ? value.hiddenReason
        : null,
    tags: quickTagsOf(value.tags),
    photos: photosOf(value.photos),
  };
}

export interface OwnSellerRating {
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly satisfaction: number;
}

export interface MyReviews {
  readonly reviews: readonly OwnReview[];
  readonly sellerRatings: readonly OwnSellerRating[];
}

export function myReviewsOf(body: unknown): MyReviews | null {
  if (!isRecord(body) || !Array.isArray(body.reviews) || !Array.isArray(body.sellerRatings)) {
    return null;
  }
  const reviews = body.reviews.map(ownReviewOf);
  if (reviews.some((review) => review === null)) return null;
  const sellerRatings: OwnSellerRating[] = [];
  for (const item of body.sellerRatings) {
    if (!isRecord(item)) return null;
    const sellerOrderId = uuid(item.sellerOrderId);
    const sellerId = uuid(item.sellerId);
    const satisfaction = stars(item.satisfaction);
    if (sellerOrderId === null || sellerId === null || satisfaction === null) return null;
    // A rating a moderator took down is not shown as the buyer's current rating.
    if (item.status === 'published') sellerRatings.push({ sellerOrderId, sellerId, satisfaction });
  }
  return { reviews: reviews as OwnReview[], sellerRatings };
}

export interface ToReviewProduct {
  readonly productId: string;
  readonly offerId: string;
  readonly sellerId: string;
  readonly sellerOrderId: string;
  readonly deliveredAt: string;
  readonly windowEndsAt: string;
}
export interface ToReviewSellerOrder {
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly deliveredAt: string;
  readonly windowEndsAt: string;
}
export interface ToReview {
  readonly products: readonly ToReviewProduct[];
  readonly sellerOrders: readonly ToReviewSellerOrder[];
  /**
   * The quick tags the form offers and how many one review may carry (reviews v2 phase 3);
   * `offered` empty: no tags on the form.
   */
  readonly quickTags: QuickTagChoice;
  /** How many photos one review may carry (reviews v2 phase 6); 0: the form offers none. */
  readonly photosMax: number;
}
export interface QuickTagChoice {
  readonly offered: readonly QuickTag[];
  readonly max: number;
}
export const NO_QUICK_TAGS: QuickTagChoice = { offered: [], max: 0 };

function quickTagChoiceOf(value: unknown): QuickTagChoice {
  if (!isRecord(value)) return NO_QUICK_TAGS;
  const { max } = value;
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1) return NO_QUICK_TAGS;
  const offered = quickTagsOf(value.offered);
  return offered.length === 0 ? NO_QUICK_TAGS : { offered, max };
}

export function toReviewOf(body: unknown): ToReview | null {
  if (!isRecord(body) || !Array.isArray(body.products) || !Array.isArray(body.sellerOrders)) {
    return null;
  }
  const products: ToReviewProduct[] = [];
  for (const item of body.products) {
    if (!isRecord(item)) return null;
    const productId = uuid(item.productId);
    const offerId = uuid(item.offerId);
    const sellerId = uuid(item.sellerId);
    const sellerOrderId = uuid(item.sellerOrderId);
    const deliveredAt = instant(item.deliveredAt);
    const windowEndsAt = instant(item.windowEndsAt);
    if (productId === null || offerId === null || sellerId === null) return null;
    if (sellerOrderId === null || deliveredAt === null || windowEndsAt === null) return null;
    products.push({ productId, offerId, sellerId, sellerOrderId, deliveredAt, windowEndsAt });
  }
  const sellerOrders: ToReviewSellerOrder[] = [];
  for (const item of body.sellerOrders) {
    if (!isRecord(item)) return null;
    const sellerOrderId = uuid(item.sellerOrderId);
    const sellerId = uuid(item.sellerId);
    const deliveredAt = instant(item.deliveredAt);
    const windowEndsAt = instant(item.windowEndsAt);
    if (sellerOrderId === null || sellerId === null) return null;
    if (deliveredAt === null || windowEndsAt === null) return null;
    sellerOrders.push({ sellerOrderId, sellerId, deliveredAt, windowEndsAt });
  }
  const photosMax = isRecord(body.photos) ? wholeOf(body.photos.max) : null;
  return {
    products,
    sellerOrders,
    quickTags: quickTagChoiceOf(body.quickTags),
    photosMax: Math.min(photosMax ?? 0, MAX_REVIEW_PHOTOS),
  };
}

/**
 * One delivered seller order that still waits for the buyer (reviews v2 phase 5b): the products
 * of it that can still be reviewed (each product is listed under its latest delivered purchase)
 * and whether the seller can still be rated. The review form is one per such order.
 */
export interface PendingOrder {
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly deliveredAt: string;
  readonly windowEndsAt: string;
  readonly products: readonly ToReviewProduct[];
  readonly rateSeller: boolean;
}

/** What waits for a review, by seller order, newest delivery first. */
export function pendingOrdersOf(toReview: ToReview): PendingOrder[] {
  interface Building {
    readonly head: ToReviewSellerOrder;
    readonly products: ToReviewProduct[];
    rateSeller: boolean;
  }
  const byOrder = new Map<string, Building>();
  const entry = (head: ToReviewSellerOrder): Building => {
    const known = byOrder.get(head.sellerOrderId);
    if (known !== undefined) return known;
    const made: Building = { head, products: [], rateSeller: false };
    byOrder.set(head.sellerOrderId, made);
    return made;
  };
  for (const order of toReview.sellerOrders) entry(order).rateSeller = true;
  for (const product of toReview.products) entry(product).products.push(product);
  return [...byOrder.values()]
    .map(({ head, products, rateSeller }) => ({
      sellerOrderId: head.sellerOrderId,
      sellerId: head.sellerId,
      deliveredAt: head.deliveredAt,
      windowEndsAt: head.windowEndsAt,
      products,
      rateSeller,
    }))
    .sort((a, b) => Date.parse(b.deliveredAt) - Date.parse(a.deliveredAt));
}

/**
 * Where a review link points (the order page's one-tap stars, the "How was your order?" mail):
 * the account's reviews page, opened on one seller order's form, with one product's stars filled
 * in. The link is only a pointer: the page asks for the buyer's own sign-in, and nothing is sent
 * until the buyer presses Submit.
 */
export interface ReviewTarget {
  readonly sellerOrderId: string;
  readonly productId: string | null;
  readonly stars: number | null;
}

export function reviewLinkOf(target: ReviewTarget): string {
  const query = new URLSearchParams({ order: target.sellerOrderId });
  if (target.productId !== null) query.set('product', target.productId);
  if (target.stars !== null) query.set('stars', String(target.stars));
  return `/account/reviews?${query.toString()}`;
}

/** The target in the page's query; null when it names no seller order. Bad parts are dropped. */
export function reviewTargetOf(query: { get(name: string): string | null }): ReviewTarget | null {
  const sellerOrderId = uuid(query.get('order'));
  if (sellerOrderId === null) return null;
  const productId = uuid(query.get('product'));
  const raw = query.get('stars');
  const stars = raw !== null && /^[1-5]$/u.test(raw) ? Number(raw) : null;
  return { sellerOrderId, productId, stars: productId === null ? null : stars };
}

/** The average as the page writes it: one decimal, "4.6", in the language's own separator. */
export const averageOf = (times100: number, locale = 'en'): string =>
  new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(times100 / 100);

/** The share of one star row, in whole percent of all reviews. */
export function shareOf(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * 100);
}
