import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The photo an invisible mark number belongs to (photo studio 3g), as Check a photo shows it. */
export interface PhotoMarkOwner {
  readonly imageId: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  /** The product's code; null once the product row is gone. */
  readonly productCode: string | null;
  /** `PLATFORM` or `SELLER`; null once the product row is gone. */
  readonly productScope: 'PLATFORM' | 'SELLER' | null;
  /** The owning seller of a seller's product (sellers module id); null otherwise. */
  readonly sellerId: Id<'Seller'> | null;
  /** The photo now: still on the product, taken down, or deleted (the number outlives it). */
  readonly photoState: 'clean' | 'taken-down' | 'deleted';
  /** When the number was drawn (the photo's first marked studio set). */
  readonly markedAt: Temporal.Instant;
}

/** Reads `product_image_marks` and what the number points to (photo studio 3g). */
export interface PhotoMarkReader {
  /** The photo of the Market that holds this number; null when no photo does. */
  ownerOf(market: MarketContext, mark: number): Promise<PhotoMarkOwner | null>;
}

export const PHOTO_MARK_READER = Symbol('PHOTO_MARK_READER');
