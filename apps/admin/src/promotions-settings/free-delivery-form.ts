import { parseAmount } from '../wallet/money.ts';
import { decimalOf } from './form.ts';
import type { FreeDeliveryView, FreeShippingMode } from './types.ts';

// The draft of the free-delivery card and the one request it turns into. Pure functions.

export interface FreeDeliveryDraft {
  readonly enabled: boolean;
  readonly mode: FreeShippingMode;
  /** Decimal amounts in the Market currency, as typed. */
  readonly defaultAmount: string;
  readonly sellerDefault: string;
}

export type FreeDeliveryField = 'enabled' | 'mode' | 'defaultAmount' | 'sellerDefault';

export interface FreeDeliveryBody {
  readonly expectedVersion: number;
  readonly enabled?: boolean;
  readonly mode?: FreeShippingMode;
  readonly defaultMinor?: string;
  readonly sellerDefaultMinor?: string;
}

export function freeDeliveryDraftOf(saved: FreeDeliveryView): FreeDeliveryDraft {
  return {
    enabled: saved.enabled,
    mode: saved.mode,
    defaultAmount: decimalOf(saved.defaultMinor, saved.currency),
    sellerDefault: decimalOf(saved.sellerDefaultMinor, saved.currency),
  };
}

export interface FreeDeliveryChanges {
  /** What differs from the saved settings. */
  readonly changed: readonly FreeDeliveryField[];
  readonly invalid: readonly ('defaultAmount' | 'sellerDefault')[];
  /** The one request; null with nothing to save or while an amount is wrong. */
  readonly body: FreeDeliveryBody | null;
}

/**
 * Edits of the way that is not chosen (now hidden) are saved with the rest, so changing how it is
 * earned loses none; a default left half typed there is no edit.
 */
export function freeDeliveryChanges(
  saved: FreeDeliveryView,
  draft: FreeDeliveryDraft,
): FreeDeliveryChanges {
  const changed: FreeDeliveryField[] = [];
  const invalid: ('defaultAmount' | 'sellerDefault')[] = [];
  const shown = draft.mode === 'PER_SELLER' ? 'sellerDefault' : 'defaultAmount';

  /** The typed default in minor units, or undefined when it is as saved or wrong. */
  const amountOf = (field: 'defaultAmount' | 'sellerDefault', was: string): string | undefined => {
    if (draft[field].trim() === decimalOf(was, saved.currency)) return undefined;
    const parsed = parseAmount(draft[field], saved.currency);
    if (parsed.ok && parsed.minor === was) return undefined;
    if (!parsed.ok && field !== shown) return undefined;
    changed.push(field);
    if (!parsed.ok) invalid.push(field);
    return parsed.ok ? parsed.minor : undefined;
  };

  if (draft.enabled !== saved.enabled) changed.push('enabled');
  if (draft.mode !== saved.mode) changed.push('mode');
  const defaultMinor = amountOf('defaultAmount', saved.defaultMinor);
  const sellerDefaultMinor = amountOf('sellerDefault', saved.sellerDefaultMinor);
  return {
    changed,
    invalid,
    body:
      changed.length === 0 || invalid.length > 0
        ? null
        : {
            expectedVersion: saved.version,
            ...(draft.enabled === saved.enabled ? {} : { enabled: draft.enabled }),
            ...(draft.mode === saved.mode ? {} : { mode: draft.mode }),
            ...(defaultMinor === undefined ? {} : { defaultMinor }),
            ...(sellerDefaultMinor === undefined ? {} : { sellerDefaultMinor }),
          },
  };
}

/** The smallest and the largest amount, or null when there is none. */
export function amountRange(
  rows: readonly { readonly thresholdMinor: string }[],
): { readonly from: string; readonly to: string } | null {
  if (rows.length === 0) return null;
  const sorted = rows
    .map((row) => BigInt(row.thresholdMinor))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { from: String(sorted[0]), to: String(sorted.at(-1)) };
}
