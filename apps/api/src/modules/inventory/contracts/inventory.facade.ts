import type { CallContext, Id, Result, Temporal, TimeSpan } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** At most this many keys per batch call; a larger call is refused whole. */
export const MAX_AVAILABILITY_BATCH = 200;

export interface SellUnitKey {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/** The map key of a {@link SellUnitKey}. */
export function sellUnitKeyOf(key: SellUnitKey): string {
  return `${key.offerId}/${key.variantId}`;
}

/**
 * What can be bought now. `sellable` is the exact count for the cart's quantity check and must
 * never be shown to a buyer; the public statement is `status` plus `onlyLeft` (set for `low`).
 */
export interface SellUnitAvailability {
  readonly sellable: number;
  readonly status: 'in-stock' | 'low' | 'out';
  readonly onlyLeft: number | null;
}

/** Per requested key. A key with no stock is present with `sellable: 0` and status `out`. */
export type AvailabilityMap = ReadonlyMap<string, SellUnitAvailability>;

export interface InventoryValidationFailed {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

export interface InventoryBatchTooLarge {
  readonly code: 'batch.too-large';
}

/** Per requested key (`sellUnitKeyOf`): when it was in stock. */
export type InStockSpansMap = ReadonlyMap<string, readonly TimeSpan[]>;

/** The public facade of `inventory`. Takes the caller's `CallContext` unchanged; advisory. */
export interface InventoryFacade {
  availability(
    context: CallContext,
    keys: readonly SellUnitKey[],
  ): Promise<
    Result<AvailabilityMap, AccessDenied | InventoryValidationFailed | InventoryBatchTooLarge>
  >;

  /**
   * When each key (at most {@link MAX_AVAILABILITY_BATCH}) had at least one unit a buyer could order,
   * from `from` on: ascending, apart, the last span open while it lasts. The fact behind promotions'
   * was-price rule. No number, and no reason. A key is absent (not known) when it
   * has no stock signal yet or is of another Market, when its history does not agree with its present
   * status, or when it ran out or came back more than 200 times since `from`. A known key that had no
   * stock has an empty list. In-process only.
   */
  inStockSpans(
    context: CallContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<
    Result<InStockSpansMap, AccessDenied | InventoryValidationFailed | InventoryBatchTooLarge>
  >;
}

/** Nest token of the {@link InventoryFacade}, provided and exported by `InventoryModule`. */
export const INVENTORY_FACADE = Symbol('INVENTORY_FACADE');
