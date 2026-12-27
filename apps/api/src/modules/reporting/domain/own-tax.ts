import type { FeeChargeKind } from './order-net-revenue';
import type { SellerTaxStatus } from './seller-tax';

// Mondapac's own indirect tax (GST in Australia) on what it supplies and buys, for Analytics > Tax.
// Nothing here works a tax out: every tax is the one an order, a ledger row, a courier invoice or a
// Stripe fee has on record, and one that is not on record is counted as missing, never as 0.

/** What Mondapac supplies, and what refunds give back of it. Every amount is positive. */
export const OWN_TAX_SUPPLIES = [
  'commission',
  'commission-refund',
  'delivery',
  'delivery-refund',
] as const;
export type OwnTaxSupply = (typeof OWN_TAX_SUPPLIES)[number];

/** The supplies of one kind in a period, by Mondapac's registration frozen on their orders. */
export interface OwnTaxSupplyGroup {
  readonly supply: OwnTaxSupply;
  readonly status: SellerTaxStatus;
  readonly taxRecorded: boolean;
  /** Seller orders, or refunds for `delivery-refund`. */
  readonly items: number;
  /** Without the recorded tax. */
  readonly net: bigint;
  readonly tax: bigint;
}

/** What Mondapac buys: a courier's invoice, Stripe's fee for a card payment or for a dispute. */
export type OwnTaxCost = 'courier-invoice' | FeeChargeKind;

/** The costs of one kind and currency in the days asked for. A credit note counts below zero. */
export interface OwnTaxCostGroup {
  readonly cost: OwnTaxCost;
  /** Stripe takes a fee in the currency of its balance, which can differ from the Market's. */
  readonly currency: string;
  readonly documents: number;
  /** Tax included. */
  readonly amount: bigint;
  /** The tax on record, of the documents that state one. */
  readonly tax: bigint;
  /** Of `documents`, those whose tax is not on record. */
  readonly withoutTax: { readonly documents: number; readonly amount: bigint };
}

/** One kind of supply in a period, added up. */
export interface OwnTaxSupplyTotals {
  readonly items: number;
  /** Without the tax on record; also what counts towards a registration limit. */
  readonly net: bigint;
  readonly tax: bigint;
  /** Commission on which no tax was due, as Mondapac was not registered when the order was placed. */
  readonly notRegistered: { readonly items: number; readonly net: bigint };
  /** Those whose tax nobody recorded: `tax` is then too low and must not be shown as the whole. */
  readonly missing: { readonly items: number; readonly net: bigint };
}

const NONE = { items: 0, net: 0n };
const add = (total: typeof NONE, group: OwnTaxSupplyGroup) => ({
  items: total.items + group.items,
  net: total.net + group.net,
});

/**
 * The totals of each supply. Without a tax row, a commission of an order placed while Mondapac was not
 * registered carries none, and any other is missing one. The tax of a delivery is saved on its order
 * whatever Mondapac's registration was (ADR-0073), so a delivery without one is always missing it.
 */
export function ownTaxSupplyTotals(
  groups: readonly OwnTaxSupplyGroup[],
): Readonly<Record<OwnTaxSupply, OwnTaxSupplyTotals>> {
  const totalsOf = (supply: OwnTaxSupply): OwnTaxSupplyTotals => {
    const isCommission = supply === 'commission' || supply === 'commission-refund';
    let totals: OwnTaxSupplyTotals = { ...NONE, tax: 0n, notRegistered: NONE, missing: NONE };
    for (const group of groups) {
      if (group.supply !== supply) continue;
      const untaxed = !group.taxRecorded && isCommission && group.status === 'not-registered';
      totals = {
        ...add(totals, group),
        tax: totals.tax + group.tax,
        notRegistered: untaxed ? add(totals.notRegistered, group) : totals.notRegistered,
        missing: group.taxRecorded || untaxed ? totals.missing : add(totals.missing, group),
      };
    }
    return totals;
  };
  return {
    commission: totalsOf('commission'),
    'commission-refund': totalsOf('commission-refund'),
    delivery: totalsOf('delivery'),
    'delivery-refund': totalsOf('delivery-refund'),
  };
}
