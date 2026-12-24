import type { CallContext } from '@mondapac/shared-kernel';

/** A slider or showcase, by the name admins gave it; null when the caller may not see that kind. */
export interface BrandContentItem {
  readonly id: string;
  readonly name: string | null;
}

/** What of the site's content names one brand by its id. */
export interface BrandContentUse {
  readonly sliders: readonly BrandContentItem[];
  readonly showcases: readonly BrandContentItem[];
  /** Whether the menu chosen for the brand's page would go to the target's page. */
  readonly menuPage: boolean;
}

/**
 * The content that would name `targetId` after a merge of `brandIds` into it (brands upgrade PR
 * 2.2). Null when it cannot be read now: the impact box then says so, and never guesses "none".
 */
export interface BrandContentUses {
  usesOf(
    context: CallContext,
    input: { readonly targetId: string; readonly brandIds: readonly string[] },
  ): Promise<ReadonlyMap<string, BrandContentUse> | null>;
}

/** Nest token of the {@link BrandContentUsesRegistry}, provided and exported by `CatalogModule`. */
export const BRAND_CONTENT_USES = Symbol('CATALOG_BRAND_CONTENT_USES');

/**
 * The binding of {@link BrandContentUses}. Storefront owns the site's content and imports catalog,
 * so catalog cannot ask it: storefront registers itself here. Null until it has.
 */
export interface BrandContentUsesRegistry extends BrandContentUses {
  register(source: BrandContentUses): void;
}
