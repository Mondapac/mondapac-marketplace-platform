import { describe, expect, it } from 'vitest';
import {
  averageOf,
  myReviewsOf,
  productSummaryOf,
  reviewsPageBody,
  reviewsPageOf,
  sellerRingsOf,
  shareOf,
  toReviewOf,
} from '../src/reviews/reviews-model.ts';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const review = (extra: object = {}) => ({
  id: ID,
  rating: 4,
  title: 'Fresh',
  body: 'Good.',
  locale: 'en',
  author: { kind: 'named', name: 'Sara K.' },
  boughtFrom: { offerId: OFFER, sellerId: SELLER },
  publishedOn: '2026-10-12',
  editedOn: null,
  helpfulCount: 0,
  reply: null,
  ...extra,
});

describe('product summary', () => {
  it('reads the counts and the average', () => {
    expect(
      productSummaryOf({
        productId: ID,
        count: 5,
        averageTimes100: 460,
        histogram: [0, 0, 1, 1, 3],
        shown: true,
      }),
    ).toEqual({
      count: 5,
      averageTimes100: 460,
      histogram: [0, 0, 1, 1, 3],
      shown: true,
      reportReasons: [],
      tagCounts: [],
      photos: { uploads: 0, reviewsWithPhotos: 0, strip: [] },
    });
  });
  it('keeps the photo counts and the strip, dropping a photo that is not one (phase 6)', () => {
    const P1 = '0190a000-0000-7000-8000-0000000000f1';
    const P2 = '0190a000-0000-7000-8000-0000000000f2';
    const summary = productSummaryOf({
      count: 2,
      averageTimes100: 450,
      histogram: [0, 0, 0, 1, 1],
      shown: true,
      photos: {
        uploads: 5,
        reviewsWithPhotos: 2,
        strip: [
          { id: P1, reviewId: ID, width: 1280, height: 960 },
          { id: 'not-an-id', reviewId: ID, width: 10, height: 10 },
          { id: P2, reviewId: ID, width: 0, height: 10 },
          { id: P1, reviewId: ID, width: 1280, height: 960 },
          { id: P2.toUpperCase(), reviewId: 'x', width: 10, height: 10 },
        ],
      },
    });
    expect(summary?.photos).toEqual({
      uploads: 3,
      reviewsWithPhotos: 2,
      strip: [{ id: P1, reviewId: ID, width: 1280, height: 960 }],
    });
    expect(
      productSummaryOf({
        count: 0,
        histogram: [0, 0, 0, 0, 0],
        shown: false,
        photos: { uploads: -1 },
      })?.photos,
    ).toEqual({ uploads: 0, reviewsWithPhotos: 0, strip: [] });
  });
  it('keeps the tag counts this site knows, in the list order, and drops a bad count', () => {
    expect(
      productSummaryOf({
        count: 3,
        averageTimes100: 400,
        histogram: [0, 0, 0, 3, 0],
        shown: true,
        tagCounts: [
          { tag: 'damaged', count: 1 },
          { tag: 'tasty', count: 4 },
          { tag: 'fresh', count: 2 },
          { tag: 'good-value', count: 0 },
          { tag: 'not-fresh', count: 'x' },
        ],
      })?.tagCounts,
    ).toEqual([
      { tag: 'fresh', count: 2 },
      { tag: 'damaged', count: 1 },
    ]);
  });
  it('keeps the report reasons this site knows, in its own order', () => {
    expect(
      productSummaryOf({
        count: 0,
        averageTimes100: null,
        histogram: [0, 0, 0, 0, 0],
        shown: false,
        reportReasons: ['fake', 'new-reason', 'abusive'],
      })?.reportReasons,
    ).toEqual(['abusive', 'fake']);
  });
  it('refuses a body that is not a summary', () => {
    expect(productSummaryOf(null)).toBeNull();
    expect(productSummaryOf({ count: 1, histogram: [1, 0, 0, 0], shown: true })).toBeNull();
    expect(productSummaryOf({ count: -1, histogram: [0, 0, 0, 0, 0], shown: true })).toBeNull();
  });
  it('writes one decimal and whole percents', () => {
    expect(averageOf(460)).toBe('4.6');
    expect(averageOf(433)).toBe('4.3');
    expect(shareOf(1, 3)).toBe(33);
    expect(shareOf(0, 0)).toBe(0);
  });
});

describe('published reviews page', () => {
  it('reads reviews, authors and the cursor', () => {
    const page = reviewsPageOf({
      reviews: [
        review(),
        review({ id: OFFER, author: { kind: 'verified-buyer' } }),
        review({ id: SELLER, author: { kind: 'former-customer' }, title: null, body: null }),
      ],
      nextCursor: SELLER,
    });
    expect(page?.reviews.map((r) => r.author.kind)).toEqual([
      'named',
      'verified-buyer',
      'former-customer',
    ]);
    expect(page?.nextCursor).toBe(SELLER);
  });
  it('shows "Verified buyer" for a named author without a usable name, never an empty name', () => {
    const page = reviewsPageOf({
      reviews: [review({ author: { kind: 'named', name: '   ' } })],
      nextCursor: null,
    });
    expect(page?.reviews[0]?.author).toEqual({ kind: 'verified-buyer' });
  });
  it('reads at most three valid photos of a review, and none when the API sends none', () => {
    const P = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`;
    const page = reviewsPageOf({
      reviews: [
        review({
          photos: [
            { id: P(1), width: 1280, height: 960 },
            { id: 'nope', width: 1, height: 1 },
            { id: P(2), width: 960, height: 1280 },
            { id: P(3), width: 100, height: 100 },
            { id: P(4), width: 100, height: 100 },
          ],
        }),
        review({ id: OFFER }),
      ],
      nextCursor: null,
    });
    expect(page?.reviews[0]?.photos.map((p) => p.id)).toEqual([P(1), P(2), P(3)]);
    expect(page?.reviews[1]?.photos).toEqual([]);
  });
  it('writes a page back in the API shape, so the site route round-trips it', () => {
    const page = reviewsPageOf({
      reviews: [review({ tags: ['fresh'], photos: [{ id: OFFER, width: 9, height: 9 }] })],
      nextCursor: SELLER,
    })!;
    expect(reviewsPageOf(JSON.parse(JSON.stringify(reviewsPageBody(page))))).toEqual(page);
  });
  it('refuses a review with a rating outside 1 to 5 or a bad id', () => {
    expect(reviewsPageOf({ reviews: [review({ rating: 6 })], nextCursor: null })).toBeNull();
    expect(reviewsPageOf({ reviews: [review({ id: 'x' })], nextCursor: null })).toBeNull();
    expect(reviewsPageOf({ reviews: [], nextCursor: 'not-an-id' })).toBeNull();
  });
});

describe("the buyer's own reads", () => {
  it('reads what waits for a review', () => {
    const answer = toReviewOf({
      products: [
        {
          productId: ID,
          offerId: OFFER,
          sellerId: SELLER,
          sellerOrderId: ID,
          deliveredAt: '2026-10-01T00:00:00.000Z',
          windowEndsAt: '2026-11-30T00:00:00.000Z',
        },
      ],
      sellerOrders: [],
    });
    expect(answer?.products).toHaveLength(1);
    // An older API sends no quick tags: the form offers none.
    expect(answer?.quickTags).toEqual({ offered: [], max: 0 });
    expect(
      toReviewOf({
        products: [],
        sellerOrders: [],
        quickTags: { offered: ['damaged', 'tasty', 'fresh'], max: 3 },
      })?.quickTags,
    ).toEqual({ offered: ['fresh', 'damaged'], max: 3 });
    expect(
      toReviewOf({ products: [], sellerOrders: [], quickTags: { offered: ['fresh'], max: 0 } })
        ?.quickTags,
    ).toEqual({ offered: [], max: 0 });
    expect(answer?.photosMax).toBe(0);
    expect(toReviewOf({ products: [], sellerOrders: [], photos: { max: 3 } })?.photosMax).toBe(3);
    expect(toReviewOf({ products: [], sellerOrders: [], photos: { max: 9 } })?.photosMax).toBe(3);
    expect(toReviewOf({ products: [{}], sellerOrders: [] })).toBeNull();
  });
  it('keeps only published seller ratings', () => {
    const own = {
      id: ID,
      productId: ID,
      offerId: OFFER,
      sellerId: SELLER,
      rating: 5,
      title: null,
      body: null,
      anonymous: false,
      status: 'held',
      editableUntil: '2026-11-30T00:00:00.000Z',
    };
    const mine = myReviewsOf({
      reviews: [own],
      sellerRatings: [
        { sellerOrderId: ID, sellerId: SELLER, satisfaction: 4, status: 'published' },
        { sellerOrderId: OFFER, sellerId: SELLER, satisfaction: 1, status: 'hidden' },
      ],
    });
    expect(mine?.reviews[0]?.status).toBe('held');
    expect(mine?.reviews[0]?.photos).toEqual([]);
    expect(mine?.sellerRatings).toHaveLength(1);
  });
});

describe('sellerRingsOf', () => {
  const summary = (extra: object = {}) => ({
    sellerId: SELLER,
    count: 24,
    minimumCount: 10,
    meetsMinimum: true,
    averageTimes100: 450,
    histogram: [0, 0, 1, 5, 18],
    satisfiedBps: 9167,
    asDescribedBps: 9500,
    arrivedOkBps: 9800,
    ...extra,
  });

  it('turns the shares into whole percents', () => {
    expect(sellerRingsOf(summary())).toEqual({
      satisfaction: 92,
      asDescribed: 95,
      onTime: 98,
      count: 24,
    });
  });

  it('shows no rings below the Market minimum or when a share is off', () => {
    expect(sellerRingsOf(summary({ meetsMinimum: false, satisfiedBps: null }))).toBeNull();
    expect(sellerRingsOf(summary({ arrivedOkBps: null }))).toBeNull();
    expect(sellerRingsOf(summary({ asDescribedBps: 12000 }))).toBeNull();
    expect(sellerRingsOf('nope')).toBeNull();
  });
});
