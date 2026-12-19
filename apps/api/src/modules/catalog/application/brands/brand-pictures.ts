import type { MarketContext } from '@mondapac/shared-kernel';
import type { BrandContent } from '../../domain/brand';
import { brandPictureOf, type BrandPictureView } from '../../domain/brand-image';
import type { BrandImageStore } from '../ports/brand-image.store';
import type { ValidationFailure } from './brand-views';

/**
 * Checks the pictures a brand save names (brands v2 phase 2): each id must be an uploaded brand
 * picture of the right slot (`logoImageId` a logo, `headerImageId` a header). An id the brand
 * already had is not checked again. Runs in the save's unit; null when every id is fine.
 */
export async function wrongBrandPictures(
  images: BrandImageStore,
  market: MarketContext,
  content: Pick<BrandContent, 'logoImageId' | 'headerImageId'>,
  before: Pick<BrandContent, 'logoImageId' | 'headerImageId'> | null,
): Promise<ValidationFailure | null> {
  const wanted: { path: string; id: string; slot: 'logo' | 'header' }[] = [];
  if (content.logoImageId !== null && content.logoImageId !== before?.logoImageId) {
    wanted.push({ path: 'logoImageId', id: content.logoImageId, slot: 'logo' });
  }
  if (content.headerImageId !== null && content.headerImageId !== before?.headerImageId) {
    wanted.push({ path: 'headerImageId', id: content.headerImageId, slot: 'header' });
  }
  if (wanted.length === 0) return null;
  const facts = await images.facts(
    market,
    wanted.map((entry) => entry.id),
  );
  // An unknown picture and one uploaded for the other slot are alike.
  const fields = wanted
    .filter((entry) => facts.get(entry.id)?.slot !== entry.slot)
    .map((entry) => ({ path: entry.path, code: 'not-found' }));
  return fields.length === 0 ? null : { code: 'validation.failed', fields };
}

/** The logo and header of a brand with the paths of their sizes, for the admin page. */
export async function brandPicturesOf(
  images: BrandImageStore,
  market: MarketContext,
  brand: { readonly logoImageId: string | null; readonly headerImageId: string | null },
): Promise<{ readonly logo: BrandPictureView | null; readonly header: BrandPictureView | null }> {
  const ids = [brand.logoImageId, brand.headerImageId].filter((id): id is string => id !== null);
  const facts = await images.facts(market, ids);
  const pictureOf = (id: string | null, slot: 'logo' | 'header') => {
    const found = id === null ? undefined : facts.get(id);
    return found === undefined || found.slot !== slot
      ? null
      : brandPictureOf(market.marketId, slot, found);
  };
  return {
    logo: pictureOf(brand.logoImageId, 'logo'),
    header: pictureOf(brand.headerImageId, 'header'),
  };
}
