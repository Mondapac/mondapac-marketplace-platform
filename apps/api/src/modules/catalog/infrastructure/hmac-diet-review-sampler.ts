import { createHmac, hkdfSync } from 'node:crypto';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { DietReviewSampler } from '../application/ports/diet-review';
import { FOOD_FACTS_HASH } from '../domain/diet-review';
import { sampleBucketOf } from '../domain/offer-post-review';

const SECRET_BYTES = 32;

/** The HKDF info of the key: distinct from the Offer sample, the rate counters and every other label. */
const SAMPLING_INFO = 'catalog.diet-review-sampling';

/**
 * {@link DietReviewSampler} (diet and allergen DA2): HMAC-SHA-256 under a key derived with
 * HKDF-SHA-256 from the catalog stack secret (its own info label), over `JSON.stringify(
 * ['diet-review-sample', marketId, productId, factsHash])`; the first four bytes, big-endian,
 * scaled to a bucket of 0 to 9,999. Without the key nobody can tell which facts are drawn. The
 * secret, the key and the digest are never logged or returned.
 */
export class HmacDietReviewSampler implements DietReviewSampler {
  readonly #key: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) throw new TypeError('The catalog secret is 32 bytes');
    this.#key = Buffer.from(
      hkdfSync('sha256', secret, new Uint8Array(0), SAMPLING_INFO, SECRET_BYTES),
    );
  }

  bucketOf(market: MarketContext, productId: Id<'Product'>, factsHash: string): number {
    if (typeof productId !== 'string' || productId.length === 0) {
      throw new TypeError('A sampled product id is a non-empty string');
    }
    if (!FOOD_FACTS_HASH.test(factsHash)) throw new TypeError('A sampled fingerprint is sha256');
    const digest = createHmac('sha256', this.#key)
      .update(JSON.stringify(['diet-review-sample', market.marketId, productId, factsHash]))
      .digest();
    return sampleBucketOf(digest);
  }
}
