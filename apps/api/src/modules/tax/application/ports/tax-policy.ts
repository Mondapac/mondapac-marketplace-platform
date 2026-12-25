import type { MarketContext } from '@mondapac/shared-kernel';
import type { ByCategoryParams } from '../../domain/strategy';

/** The Market's tax settings (Market config `tax` and the catalog's tax categories). */
export interface TaxSettings {
  /**
   * The built-in strategy, in force while no strategy is active: a rate for every tax category of
   * the Market, and the default rate of a line in none (such as a delivery).
   */
  readonly builtIn: ByCategoryParams;
  /** The tax category codes of the Market: what a by-category strategy may name. */
  readonly categoryCodes: readonly string[];
  /** The same categories with the message key each is shown by (from the Market file). */
  readonly categories: readonly { readonly code: string; readonly labelKey: string }[];
}

export interface TaxPolicy {
  /** Null when the Market has no tax settings: tax is unavailable (fail closed). */
  settings(market: MarketContext): TaxSettings | null;
}

export const TAX_POLICY = Symbol('TAX_POLICY');
