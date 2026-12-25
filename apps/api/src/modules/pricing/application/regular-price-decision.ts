import { ok } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { PriceAmount } from '../domain/price-amount';
import {
  PriceSeries,
  type SetRegularPriceError,
  type SetRegularPriceOutcome,
} from '../domain/price-series';
import type { PricingPolicy } from '../domain/pricing-policy';
import type { PricedOfferView } from './ports/offer-sell-units';
import type { VariantReference } from './reference/variant-reference';

/** What a regular price is decided on: the checked input, the stored series and R4's reference. */
export interface RegularPriceDecisionInput {
  readonly market: MarketContext;
  /** The stored series, or null for a first price on a key that has none. */
  readonly found: PriceSeries | null;
  /** Catalog's answer for the Offer: the only source of the series' product and seller copies. */
  readonly offer: PricedOfferView;
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly amount: PriceAmount;
  readonly policy: PricingPolicy;
  readonly accountId: Id<'Account'>;
  readonly taxInclusive: boolean;
  readonly now: Temporal.Instant;
  readonly ids: IdGenerator;
  /** R4: the Variant's reference read for a first price; null when the price is not measured. */
  readonly measured: VariantReference | null;
  /** The seller waits for its approval and prices an own draft product (ADR-0071 decision 2). */
  readonly beforeApproval?: boolean;
}

export interface RegularPriceDecision {
  /** The series after the decision: `found` changed in memory, or a new one for a first price. */
  readonly series: PriceSeries;
  readonly outcome: SetRegularPriceOutcome;
}

/**
 * The one domain path of a seller's regular price (seller assistant phase 1, PR 4a; design v5
 * sections 3 and 10: "every number comes from the owning module's preview, with the same code Save
 * runs"). `pricing.set-regular-price` stores what this answers; `pricing.preview-regular-prices`
 * runs the same function on a series it never stores, so a preview and a save of the same input
 * on the same stored state give the same outcome. Pure: it changes only the series in memory.
 */
export function decideRegularPrice(
  input: RegularPriceDecisionInput,
): Result<RegularPriceDecision, SetRegularPriceError> {
  const { found, offer, ids, now, policy, measured } = input;
  const series =
    found ??
    PriceSeries.create({
      id: ids.next<'PriceSeries'>(),
      marketId: input.market.marketId,
      offerId: input.offerId,
      variantId: input.variantId,
      // Copies from catalog's answer only (design 2.3; Hassan L4).
      productId: offer.productId,
      sellerId: offer.sellerId,
      currency: policy.currency,
      now,
    });
  const set = series.setRegularPrice({
    recordId: ids.next<'RegularPriceRecord'>(),
    amount: input.amount,
    submittedBy: input.accountId,
    taxInclusive: input.taxInclusive,
    now,
    policy,
    reference:
      measured?.kind === 'reference'
        ? { reference: measured.reference, bandPercent: measured.bandPercent }
        : null,
    beforeApproval: input.beforeApproval ?? false,
  });
  if (!set.ok) return set;
  return ok({ series, outcome: set.value });
}
