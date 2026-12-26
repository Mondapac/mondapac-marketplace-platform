import type { MarketContext } from '@mondapac/shared-kernel';
import type { RateTable } from '../../domain/rate-version';

/** The Market's tax settings (Market config `tax` and the catalog's tax categories). */
export interface TaxSettings {
  /**
   * The built-in rates, in force until the first version starts: one for every tax category of the
   * Market; a delivery, the commission and a line in no category take the default rate.
   */
  readonly builtIn: RateTable;
  /** The tax category codes of the Market: what a version must name. */
  readonly categoryCodes: readonly string[];
  /** The same categories with the message key each is shown by (from the Market file). */
  readonly categories: readonly { readonly code: string; readonly labelKey: string }[];
  /** The zone whose midnight starts a version. */
  readonly timeZone: string;
  readonly currency: string;
  readonly pricesIncludeTax: boolean;
  /** The Market's usual commission, only to fill in "Try an amount"; null when it has none. */
  readonly usualCommissionBps: number | null;
}

export interface TaxPolicy {
  /** Null when the Market has no tax settings: tax is unavailable (fail closed). */
  settings(market: MarketContext): TaxSettings | null;
}

export const TAX_POLICY = Symbol('TAX_POLICY');
