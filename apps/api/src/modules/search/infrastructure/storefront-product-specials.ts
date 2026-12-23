import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SiteOfferAnswer, SiteOfferSource, SlideOfferRef } from '../../storefront';
import { slideOfferKey } from '../../storefront';
import {
  MAX_SPECIAL_PRODUCTS,
  type DescribeProductSpecials,
} from '../application/use-cases/describe-product-specials.use-case';

/**
 * Storefront's site offers for `product-special` (slider PR 1.5), answered by search's own use case
 * with the caller's context. A product with no special now is `waiting`; a failed read leaves every
 * ref out, so the registry answers `unavailable` and the slide hides.
 */
export class StorefrontProductSpecials implements SiteOfferSource {
  constructor(private readonly describe: DescribeProductSpecials) {}

  async describeMany(context: CallContext, refs: readonly SlideOfferRef[]) {
    const answers = new Map<string, SiteOfferAnswer>();
    const asked = refs.flatMap((ref) => (ref.kind === 'product-special' ? [ref] : []));
    for (let start = 0; start < asked.length; start += MAX_SPECIAL_PRODUCTS) {
      const part = asked.slice(start, start + MAX_SPECIAL_PRODUCTS);
      try {
        const read = await this.describe.execute(context, {
          productIds: part.map((ref) => ref.productId),
        });
        if (!read.ok) continue;
        const { products, timeZone } = read.value;
        for (const ref of part) {
          const found = products.get(ref.productId as Id<'Product'>);
          const special = found?.special ?? null;
          answers.set(slideOfferKey(ref), {
            status: 'found',
            offer: {
              standing: special === null ? 'waiting' : 'open',
              heldBy: null,
              startsAt: null,
              endsAt: special?.endsAt ?? null,
              timeZone,
              label: found?.name ?? '',
              line:
                special === null
                  ? null
                  : {
                      kind: 'price',
                      price: special.price,
                      was: special.was,
                      from: special.from,
                      taxInclusive: special.taxInclusive,
                    },
            },
          });
        }
      } catch {
        // Left out: unavailable.
      }
    }
    return answers;
  }
}
