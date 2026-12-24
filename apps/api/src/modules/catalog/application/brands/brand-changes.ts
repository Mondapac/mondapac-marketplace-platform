import type { BrandState } from '../../domain/brand';

/** Which parts of a brand an edit changed, as the audit row says (never the text). */
export interface BrandChanges {
  readonly nameChanged: boolean;
  readonly slugChanged: boolean;
  readonly summaryChanged: boolean;
  readonly originCountryChanged: boolean;
  readonly imagesChanged: boolean;
  readonly seoChanged: boolean;
  readonly focusChanged: boolean;
}

export function brandChanges(before: BrandState, after: BrandState): BrandChanges {
  return {
    nameChanged: before.name !== after.name,
    slugChanged: before.slug !== after.slug,
    summaryChanged: before.summary !== after.summary,
    originCountryChanged: before.originCountry !== after.originCountry,
    imagesChanged:
      before.logoImageId !== after.logoImageId ||
      before.logoAlt !== after.logoAlt ||
      before.headerImageId !== after.headerImageId,
    seoChanged:
      before.seo.title !== after.seo.title ||
      before.seo.description !== after.seo.description ||
      before.seo.noindex !== after.seo.noindex,
    focusChanged:
      before.headerFocus.x !== after.headerFocus.x || before.headerFocus.y !== after.headerFocus.y,
  };
}
