// Where the Shipments stage tabs went (Orders page, phase 3): every stage tab of Shipments is a
// stage chip of the Orders list now. A link or a saved Shipments filter that names one opens the
// Orders list on the same chip, with the same part filters. Only known words are written.

import { DELIVERY_ATTENTIONS, DELIVERY_METHODS, CANCEL_KINDS, TABS } from './orders-query.ts';

/** The Shipments tab each Orders chip replaces (the words differ for one tab only). */
const CHIP_OF_SHIPMENTS_TAB: Readonly<Record<string, string>> = {
  'awaiting-acceptance': 'awaiting-acceptance',
  'pickup-waiting': 'pickup-waiting',
  attention: 'courier-problems',
  'cost-over-cap': 'cost-over-cap',
  'to-prepare': 'to-prepare',
  ready: 'ready',
  shipped: 'shipped',
  delivered: 'delivered',
  cancelled: 'cancelled',
  refunded: 'refunded',
};

/** The tabs a plain `/shipments?tab=` link may still open in Orders (the work queue's three). */
export const LINK_TABS = ['awaiting-acceptance', 'pickup-waiting', 'attention'] as const;

const FILTER_WORDS: Readonly<Record<string, readonly string[]>> = {
  deliveryMethod: DELIVERY_METHODS,
  attention: DELIVERY_ATTENTIONS,
  cancelKind: CANCEL_KINDS,
};
const PRESET = /^[a-z0-9-]{1,32}$/;

/** The Orders chip that replaces a Shipments tab; undefined for a tab Orders has no chip for. */
export function chipOfShipmentsTab(tab: string | undefined): string | undefined {
  const chip = tab === undefined ? undefined : CHIP_OF_SHIPMENTS_TAB[tab];
  return chip !== undefined && (TABS as readonly string[]).includes(chip) ? chip : undefined;
}

/**
 * `/orders` opened on the chip of a Shipments tab with its part filters (`deliveryMethod`,
 * `attention`, `cancelKind`, `paid`, `shipped`) and the seller; `movedFrom` names the saved filter
 * that was converted, so Orders can say so. Null when the tab has no chip.
 */
export function ordersHrefFromShipments(input: {
  readonly tab: string;
  readonly filters?: Readonly<Record<string, string | undefined>>;
  readonly sellerId?: string | null;
  readonly movedFrom?: string;
}): string | null {
  const chip = chipOfShipmentsTab(input.tab);
  if (chip === undefined) return null;
  const params = new URLSearchParams({ tab: chip });
  for (const [field, words] of Object.entries(FILTER_WORDS)) {
    const value = input.filters?.[field];
    if (value !== undefined && words.includes(value)) params.set(field, value);
  }
  for (const field of ['paid', 'shipped']) {
    const value = input.filters?.[field];
    if (value !== undefined && PRESET.test(value)) params.set(field, value);
  }
  if (input.sellerId) params.set('sellerId', input.sellerId);
  const name = input.movedFrom?.trim().slice(0, 80);
  if (name) params.set('movedFrom', name);
  return `/orders?${params.toString()}`;
}
