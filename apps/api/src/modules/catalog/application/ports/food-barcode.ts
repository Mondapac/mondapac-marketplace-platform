import type { CallContext } from '@mondapac/shared-kernel';

/** What the open product database answered for one GTIN. */
export type BarcodeLookupAnswer =
  /** The record's `product` object, outside data the domain reads field by field. */
  | { readonly ok: true; readonly product: unknown }
  | {
      readonly ok: false;
      /**
       * `not-found`: no record of the GTIN. `not-configured`: this stack names no User-Agent.
       * `timeout` and `unavailable`: the database did not answer in time or answered badly.
       */
      readonly failure: 'not-found' | 'not-configured' | 'timeout' | 'unavailable';
    };

/** The open product database (Open Food Facts) behind the barcode lookup. */
export interface FoodBarcodeSource {
  /** Whether this stack can ask the database at all (it names its User-Agent). */
  configured(): boolean;
  /** Looks up one GTIN (already checked); never throws for an answer of the database. */
  lookup(gtin: string, timeoutMs: number): Promise<BarcodeLookupAnswer>;
}
export const FOOD_BARCODE_SOURCE = Symbol('FOOD_BARCODE_SOURCE');

/** The Market's `food-entry-barcode` setting; off while the data licence is not cleared. */
export interface FoodBarcodeSwitch {
  on(context: CallContext): Promise<boolean>;
}
export const FOOD_BARCODE_SWITCH = Symbol('FOOD_BARCODE_SWITCH');
