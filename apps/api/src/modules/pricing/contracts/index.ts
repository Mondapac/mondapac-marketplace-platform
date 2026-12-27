// Public contracts of the pricing module (ADR-0008): event types, the permission catalogue and
// the audited actions. Other modules may import only what this file exports, through ../index.ts.
// Event definitions are declared in domain/events/ and re-exported here (ADR-0006 decision 6);
// audited actions in domain/audit/ (docs/design/domain/platform-audit.md 3.2). No Cost type is
// reachable from this file (pricing design 6.5). The facade (effective prices, days at a price) is
// in pricing.facade.ts.
export {
  EffectivePriceChanged,
  // The enum vocabulary of PriceHoldDecided, checked by notifications' seller notices.
  HOLD_OUTCOMES,
  PRICE_RECORD_KINDS,
  PriceHoldDecided,
  PriceHoldOpened,
  PRICING_EVENTS,
} from '../domain/events';
export { PRICING_AUDIT_ACTIONS } from '../domain/audit';
export {
  PRICING_COST_VIEW,
  PRICING_PERMISSIONS,
  PRICING_PRICE_EDIT,
  PRICING_PRICE_HOLD_DECIDE,
  PRICING_PRICE_HOLD_SAVED_FILTER_SHARE,
  PRICING_PRICE_HOLD_VIEW,
  PRICING_PRICE_VIEW,
} from './permissions';
export {
  MAX_PRICE_BATCH,
  MAX_PRICE_DAYS_SPANS,
  MAX_PRICE_HISTORY_WINDOW_DAYS,
  type PriceDaysAsk,
  PRICING_FACADE,
  priceKeyOf,
  type EffectivePrice,
  type EffectivePriceMap,
  type PriceKey,
  type PricingBatchTooLarge,
  type PricingFacade,
  type PricingValidationFailed,
} from './pricing.facade';
export {
  MAX_OFFERS_ON_SPECIAL,
  MAX_SPECIALS,
  PRICING_SPECIALS_FACADE,
  type PricingSpecialsFacade,
  type SpecialInForce,
} from './pricing-specials.facade';
export {
  PRICING_SELLER_DRAFTS_FACADE,
  type PricingSellerDraftsFacade,
  type SellerPriceDraftWork,
} from './pricing-seller-drafts.facade';
export {
  PRICING_WORK_QUEUE_FACADE,
  type PricingWorkQueueFacade,
} from './pricing-work-queue.facade';
export {
  PRICING_SELLER_ASSISTANT_FACADE,
  type PricingSellerAssistantFacade,
  type SellerAssistantOfferPrices,
  type SellerAssistantPricesFailure,
  type SellerAssistantVariantPrice,
} from './pricing-seller-assistant.facade';
