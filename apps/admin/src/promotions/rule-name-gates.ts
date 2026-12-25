import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../customers/types.ts';

/** Which lists the admin's own keys can read; what they cannot read stays a count. */
export interface RuleNameGates {
  readonly products: boolean;
  readonly brands: boolean;
  readonly collections: boolean;
  /** The customer groups. */
  readonly customers: boolean;
}

/** The gates of an admin, from their permission keys. */
export const ruleNameGates = (permissionKeys: readonly string[]): RuleNameGates => ({
  products: permissionKeys.includes('catalog.product.view'),
  brands: permissionKeys.includes('catalog.brand.read'),
  collections: permissionKeys.includes('storefront.showcase.read'),
  customers: permissionKeys.includes(CUSTOMERS_VIEW),
});
