// Public contracts of the shipping module (ADR-0008): the facade interface and the permission
// keys. Other modules may import only what this file exports, through ../index.ts.
export { SHIPPING_AUDIT_ACTIONS } from '../domain/audit';
export {
  SHIPPING_CARRIER_DELIVERY_VIEW,
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
  SHIPPING_DELIVERY_SETTINGS_MANAGE,
  SHIPPING_DELIVERY_SETTINGS_VIEW,
  SHIPPING_FLEET_SELECTION_MANAGE,
  SHIPPING_FLEET_SELECTION_VIEW,
  SHIPPING_PERMISSIONS,
} from './permissions';
// The pure margin function, for checkout (package 5) and any test of it.
export {
  applyDeliveryMargin,
  ROUNDING_STEPS,
  type DeliveryMargin,
  type DeliveryPricing,
  type PricedDelivery,
  type RoundingStepMinor,
} from '../domain/delivery-margin';
export {
  QUOTE_TTL_MINUTES,
  type MethodQuote,
  type QuotedDelivery,
  type SellerDeliveryQuotes,
} from '../domain/delivery-quote';
export {
  parseStoredParcel,
  type DeliveryGoods,
  type DeliveryParcel,
} from '../domain/delivery-parcel';
export { FLEET_FEE_REASONS, type FleetFeeReason } from '../domain/fleet-fee';
export { DELIVERY_METHODS, type DeliveryMethod } from '../domain/delivery-methods';
export type {
  ChoiceRefusal,
  MethodAvailability,
  SellerDeliveryAvailability,
  UnavailableReason,
  WindowRefusal,
} from '../domain/delivery-settings';
export { SHIPPING_STEP_UP_ACTIONS } from './step-up';
export {
  CarrierDeliveryProgressed,
  CourierInvoiceConfirmed,
  CourierInvoiceDisputeSettled,
  CourierInvoiceVoided,
  DeliveryChargedOverCap,
  DeliveryFallbackOverCap,
  SHIPPING_EVENTS,
} from '../domain/events';
export type { CarrierProgressView } from '../domain/carrier-progress';
export type { DeliveryDelayView, HandoverProof } from '../domain/delivery-delay';
export type { DeliveryCostView } from '../domain/delivery-cost';
export type { AdminCarrierDetailView, AdminFleetCost } from '../domain/admin-carrier-detail';
export {
  MAX_CARRIER_PROGRESS_IDS,
  MAX_DELIVERY_COST_IDS,
  SHIPPING_FACADE,
  type CarrierBookingOutcome,
  type CarrierDeliveryProgress,
  type CarrierDeliveryRequest,
  type CarrierDeliveryFailure,
  type ClearCarrierAttemptFailure,
  type UnansweredCourierTry,
  type CarrierShipment,
  type ChargeFailure,
  type FleetFeeFailure,
  type QuoteDropoff,
  type QuoteFailure,
  type QuoteSeller,
  type ShippingFacade,
  type ShippingFailure,
} from './shipping.facade';
export {
  MAX_REPORT_DELIVERIES,
  MAX_REPORT_DELIVERY_CHANGES,
  MAX_REPORT_INVOICES,
  MAX_REPORT_REGIONS,
  SHIPPING_REPORTING_FACADE,
  type CourierInvoiceReport,
  type CourierInvoicesPage,
  type DeliveryRegions,
  type DeliveryChangesPage,
  type DeliveryChangesWindow,
  type DeliveryReportCosts,
  type InvoicedDelivery,
  type ShippingReportingFacade,
  type ShippingReportingFailure,
} from './shipping-reporting.facade';
