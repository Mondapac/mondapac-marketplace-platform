import type { Id, MarketContext } from '@mondapac/shared-kernel';

/**
 * What the studio did with one seller's photos (photo studio 3i), counted over the clean photos of
 * the seller's own products. A photo is counted in the first row that fits, in this order, so the
 * rows add up to `photos`: `original` (the seller or an admin chose the Original), `studio` (a
 * studio set exists), `processing` (a job is queued or running), `failed` (a job failed and no
 * set exists), `waiting` (nothing yet: the studio was off, or the photo is older than it).
 */
export interface SellerPhotoStudioCounts {
  readonly photos: number;
  readonly original: number;
  /** Of `original`, the photos an admin forced (the seller cannot switch them back). */
  readonly originalForced: number;
  readonly studio: number;
  readonly processing: number;
  readonly failed: number;
  readonly waiting: number;
}

/** Reads the photo studio's numbers of one seller (the admin seller page's Photo studio card). */
export interface SellerPhotoStudioReader {
  counts(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPhotoStudioCounts>;
}

export const SELLER_PHOTO_STUDIO_READER = Symbol('SELLER_PHOTO_STUDIO_READER');
