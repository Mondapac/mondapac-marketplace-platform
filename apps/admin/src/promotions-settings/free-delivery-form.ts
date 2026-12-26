import { parseAmount } from '../wallet/money.ts';
import { decimalOf } from './form.ts';
import type { FreeDeliveryView, FreeShippingMode } from './types.ts';

// The draft of the free-delivery card and the one request it turns into. Pure functions.

/** An area or a seller with an amount of its own: the area's code or the seller's id. */
export interface OwnAmount {
  readonly key: string;
  readonly minor: string;
}

export interface FreeDeliveryDraft {
  readonly enabled: boolean;
  readonly mode: FreeShippingMode;
  /** Decimal amounts in the Market currency, as typed. */
  readonly defaultAmount: string;
  readonly sellerDefault: string;
  /** Only those with an amount of their own; one that is not here uses the default. */
  readonly areas: readonly OwnAmount[];
  readonly sellers: readonly OwnAmount[];
}

export type FreeDeliveryField =
  'enabled' | 'mode' | 'defaultAmount' | 'sellerDefault' | 'areas' | 'sellers';

export interface FreeDeliveryBody {
  readonly expectedVersion: number;
  readonly enabled?: boolean;
  readonly mode?: FreeShippingMode;
  readonly defaultMinor?: string;
  readonly sellerDefaultMinor?: string;
  readonly zones?: readonly { readonly zoneCode: string; readonly thresholdMinor: string | null }[];
  readonly sellers?: readonly {
    readonly sellerId: string;
    readonly thresholdMinor: string | null;
  }[];
}

const savedAreas = (saved: FreeDeliveryView): readonly OwnAmount[] =>
  saved.zones.map((zone) => ({ key: zone.zoneCode, minor: zone.thresholdMinor }));
const savedSellers = (saved: FreeDeliveryView): readonly OwnAmount[] =>
  saved.sellers.map((seller) => ({ key: seller.sellerId, minor: seller.thresholdMinor }));

export function freeDeliveryDraftOf(saved: FreeDeliveryView): FreeDeliveryDraft {
  return {
    enabled: saved.enabled,
    mode: saved.mode,
    defaultAmount: decimalOf(saved.defaultMinor, saved.currency),
    sellerDefault: decimalOf(saved.sellerDefaultMinor, saved.currency),
    areas: savedAreas(saved),
    sellers: savedSellers(saved),
  };
}

/** New and changed amounts, and null for one that goes back to the default. */
export function ownAmountChanges(
  saved: readonly OwnAmount[],
  draft: readonly OwnAmount[],
): readonly { readonly key: string; readonly minor: string | null }[] {
  const was = new Map(saved.map((row) => [row.key, row.minor]));
  const kept = new Set(draft.map((row) => row.key));
  return [
    ...draft.filter((row) => was.get(row.key) !== row.minor),
    ...saved.filter((row) => !kept.has(row.key)).map((row) => ({ key: row.key, minor: null })),
  ];
}

export interface FreeDeliveryChanges {
  /** What differs from the saved settings. */
  readonly changed: readonly FreeDeliveryField[];
  readonly invalid: readonly ('defaultAmount' | 'sellerDefault')[];
  /** How many unsaved changes the save bar counts: every area and seller is one. */
  readonly count: number;
  /** The one request; null with nothing to save or while an amount is wrong. */
  readonly body: FreeDeliveryBody | null;
}

/**
 * The amounts of the way that is not chosen are not on the screen, so they are no part of the
 * change: the areas and their default for the whole cart, the sellers and theirs per seller.
 */
export function freeDeliveryChanges(
  saved: FreeDeliveryView,
  draft: FreeDeliveryDraft,
): FreeDeliveryChanges {
  const changed: FreeDeliveryField[] = [];
  const invalid: ('defaultAmount' | 'sellerDefault')[] = [];
  const perSeller = draft.mode === 'PER_SELLER';

  /** The typed default in minor units, or undefined when it is as saved or wrong. */
  const amountOf = (field: 'defaultAmount' | 'sellerDefault', was: string): string | undefined => {
    if (draft[field].trim() === decimalOf(was, saved.currency)) return undefined;
    const parsed = parseAmount(draft[field], saved.currency);
    if (parsed.ok && parsed.minor === was) return undefined;
    changed.push(field);
    if (!parsed.ok) invalid.push(field);
    return parsed.ok ? parsed.minor : undefined;
  };

  if (draft.enabled !== saved.enabled) changed.push('enabled');
  if (draft.mode !== saved.mode) changed.push('mode');
  const defaultMinor = perSeller ? undefined : amountOf('defaultAmount', saved.defaultMinor);
  const sellerDefaultMinor = perSeller
    ? amountOf('sellerDefault', saved.sellerDefaultMinor)
    : undefined;
  const areas = perSeller ? [] : ownAmountChanges(savedAreas(saved), draft.areas);
  const sellers = perSeller ? ownAmountChanges(savedSellers(saved), draft.sellers) : [];
  const single = changed.length;
  if (areas.length > 0) changed.push('areas');
  if (sellers.length > 0) changed.push('sellers');
  return {
    changed,
    invalid,
    count: single + areas.length + sellers.length,
    body:
      changed.length === 0 || invalid.length > 0
        ? null
        : {
            expectedVersion: saved.version,
            ...(draft.enabled === saved.enabled ? {} : { enabled: draft.enabled }),
            ...(draft.mode === saved.mode ? {} : { mode: draft.mode }),
            ...(defaultMinor === undefined ? {} : { defaultMinor }),
            ...(sellerDefaultMinor === undefined ? {} : { sellerDefaultMinor }),
            ...(areas.length === 0
              ? {}
              : { zones: areas.map((row) => ({ zoneCode: row.key, thresholdMinor: row.minor })) }),
            ...(sellers.length === 0
              ? {}
              : {
                  sellers: sellers.map((row) => ({ sellerId: row.key, thresholdMinor: row.minor })),
                }),
          },
  };
}

/** The smallest and the largest amount, or null when there is none. */
export function amountRange(
  rows: readonly OwnAmount[],
): { readonly from: string; readonly to: string } | null {
  if (rows.length === 0) return null;
  const sorted = rows.map((row) => BigInt(row.minor)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { from: String(sorted[0]), to: String(sorted.at(-1)) };
}
