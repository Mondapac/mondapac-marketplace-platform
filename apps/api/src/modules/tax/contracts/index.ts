// Public contracts of the tax module (ADR-0008): the facade interface and the permission keys.
// Other modules may import only what this file exports, through ../index.ts.
export { TAX_AUDIT_ACTIONS } from '../domain/audit';
export {
  LateBoundPlacedOrders,
  TAX_PLACED_ORDERS,
  type PlacedOrders,
} from './placed-orders.contract';
export {
  LateBoundUsualCommission,
  TAX_USUAL_COMMISSION,
  type UsualCommission,
} from './usual-commission.contract';
export {
  TAX_ADVISER_ANSWER_MANAGE,
  TAX_ADVISER_ANSWER_VIEW,
  TAX_OWN_REGISTRATION_MANAGE,
  TAX_OWN_REGISTRATION_VIEW,
  TAX_PERMISSIONS,
  TAX_STRATEGY_MANAGE,
  TAX_STRATEGY_VIEW,
} from './permissions';
export {
  TAX_ADVISER_ANSWER_RECORD_STEP_UP,
  TAX_ADVISER_ANSWER_WITHDRAW_STEP_UP,
  TAX_OWN_REGISTRATION_RECORD_STEP_UP,
  TAX_OWN_REGISTRATION_WITHDRAW_STEP_UP,
  TAX_RATE_VERSION_CANCEL_STEP_UP,
  TAX_RATE_VERSION_SCHEDULE_STEP_UP,
  TAX_STEP_UP_ACTIONS,
} from './step-up';
export {
  TAX_FACADE,
  type CategoryRatesAnswer,
  type OwnRegistration,
  type TaxAnswer,
  type TaxFacade,
  type RefundChargeInput,
  type RefundLineInput,
  type RefundTaxAnswer,
  type SellerRegistration,
  type TaxFailure,
  type TaxLineAnswer,
  type TaxLineInput,
  type TaxSupplier,
} from './tax.facade';
export {
  TAX_PREVIEW_FACADE,
  type IncludedTaxAnswer,
  type IncludedTaxLineInput,
  type TaxPreviewFacade,
} from './tax-preview.facade';
