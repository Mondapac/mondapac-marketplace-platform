// Answers of the admin routes of "Free delivery by area" and "Free delivery by seller" (apps/api
// admin-own-amount-list.controller.ts). Amounts are digit strings of minor units in the Market's
// currency.

import { FREE_DELIVERY_PATH } from '../promotions-settings/types.ts';
import type { DiscountsWait, FreeShippingMode } from '../promotions-settings/types.ts';
import type { PagedAnswer, PagedSelection } from '../shared/paged-list/types.ts';

export type OwnAmountKind = 'areas' | 'sellers';

export const OWN_AMOUNTS_PATH: Readonly<Record<OwnAmountKind, string>> = {
  areas: `${FREE_DELIVERY_PATH}/areas`,
  sellers: `${FREE_DELIVERY_PATH}/sellers`,
};
export const OWN_AMOUNTS_HREF: Readonly<Record<OwnAmountKind, string>> = {
  areas: '/settings/free-delivery/areas',
  sellers: '/settings/free-delivery/sellers',
};
export const OWN_AMOUNTS_SAVED_KEY: Readonly<Record<OwnAmountKind, string>> = {
  areas: 'admin.promotions.free-delivery-areas',
  sellers: 'admin.promotions.free-delivery-sellers',
};

/** The tab of the saved amounts whose code is no service area (any more). */
export const UNKNOWN_VIEW = 'unknown';

/** The most rows one bulk change takes (`MAX_BULK_AMOUNTS` of the API). */
export const MAX_BULK_AMOUNTS = 1000;

export interface OwnAmountRow {
  /** The area's code or the seller's id. */
  readonly id: string;
  /** Null: a code that is no service area, or a seller whose name cannot be told. */
  readonly name: string | null;
  readonly region: string | null;
  /** Mondapac delivers there; null for a seller or an unknown area. */
  readonly delivers: boolean | null;
  readonly known: boolean;
  /** Its own amount; null: it uses the default. */
  readonly ownMinor: string | null;
  /** The amount that applies. */
  readonly amountMinor: string;
}

export interface OwnAmountSettings {
  readonly enabled: boolean;
  readonly mode: FreeShippingMode;
  readonly waitingFor: DiscountsWait | null;
  readonly currency: string;
  /** What a row without its own amount uses. */
  readonly defaultMinor: string;
  /** Sent back as `expectedVersion`. */
  readonly version: number;
}

export interface OwnAmountAnswer extends PagedAnswer<OwnAmountRow> {
  readonly settings: OwnAmountSettings;
  /** The regions of the Market's areas, for the filter; empty for the sellers. */
  readonly regions: readonly string[];
}

/** `remove` is for the amounts of unknown areas, `default` for the rows that have a default. */
export type OwnAmountAction = 'set' | 'default' | 'remove';

export interface OwnAmountsChanged {
  readonly matched: number;
  readonly changed: number;
  readonly version: number;
  /** Of a dry run on `matching`: stands for exactly its rows, sent back as `expectedRows`. */
  readonly rowsKey?: string;
}

/** One row (from its Actions menu) or what the selection bar holds. */
export type OwnAmountTarget =
  | { readonly kind: 'row'; readonly row: OwnAmountRow }
  | { readonly kind: 'selection'; readonly selection: PagedSelection };

export interface OwnAmountTask {
  readonly action: OwnAmountAction;
  readonly target: OwnAmountTarget;
}

/** The rows of a task as the bulk route takes them: ids, or the list's own tab, search and filters. */
export function rowsOf(target: OwnAmountTarget): {
  readonly ids?: readonly string[];
  readonly matching?: Readonly<Record<string, string>>;
} {
  if (target.kind === 'row') return { ids: [target.row.id] };
  const { selection } = target;
  if (selection.kind === 'ids') return { ids: selection.ids };
  const { tab, q, filters } = selection.query;
  return { matching: { view: tab, ...(q === '' ? {} : { q }), ...filters } };
}
