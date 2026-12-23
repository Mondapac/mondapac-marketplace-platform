import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { FOOTER_SITE_PAGES } from '../../domain/footer';
import { sitePlaceOf } from '../../domain/site-paths';
import type { SliderTarget } from '../../domain/slider-targets';
import type { StorefrontDependencies } from '../storefront-dependencies';

// A site address (a page module's `href`) as a slide's typed target. Used by the move of today's
// slides (1.4) and by Convert to slider of a Tiles row (2.3). A slide has no outside link and no
// typed path, so anything else is null and the slide keeps its words without a link.

/** What the address lookup asks: the pages, and the owners of categories, sellers and brands. */
export type AddressTargetDependencies = Pick<
  StorefrontDependencies,
  'unitOfWork' | 'pages' | 'siteTargets'
>;

/** A site address as a slide's target, asked of the owners; null when it is not one. */
export async function targetOfAddress(
  deps: AddressTargetDependencies,
  context: CallContext,
  address: unknown,
): Promise<SliderTarget | null> {
  const place = sitePlaceOf([], 'href', address);
  if (place === null) return null;
  try {
    switch (place.kind) {
      case 'page': {
        const page = place.page;
        if (page.kind === 'info-page') return { kind: 'info-page', key: page.key };
        if (page.kind !== 'site-page') return null;
        // A page buyers cannot open would hide the slide: it keeps its words without a link.
        const live = FOOTER_SITE_PAGES.some((entry) => entry.key === page.key && entry.live);
        return live ? { kind: 'site-page', key: page.key } : null;
      }
      case 'product':
        return { kind: 'product', id: place.id };
      case 'category': {
        const tree = await deps.siteTargets.categories(context, null);
        const found = tree?.find((category) => category.slug === place.slug);
        return found === undefined ? null : { kind: 'category', id: found.id };
      }
      case 'seller': {
        const seller = await deps.siteTargets.sellerOfSlug(context, place.slug);
        return seller?.id == null ? null : { kind: 'seller', id: seller.id };
      }
      case 'brand': {
        const brand = await deps.siteTargets.brandOfSlug(context, place.slug);
        return brand?.id == null ? null : { kind: 'brand', id: brand.id };
      }
      case 'landing-page': {
        const page = await deps.unitOfWork.run(
          context.market,
          async () => ok(await deps.pages.findBySlug(context.market, place.slug)),
          { readOnly: true },
        );
        return page.ok && page.value !== null && page.value.kind === 'dynamic'
          ? { kind: 'landing-page', id: page.value.id }
          : null;
      }
    }
  } catch {
    // An owner that does not answer leaves the slide without a link, never with a guess.
    return null;
  }
}
