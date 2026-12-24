import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of shipping: the fleet-selection models and the delivery settings. What
// changes which provider carries an order or what a buyer is charged is a protected platform key:
// only the Platform Administrator holds it by definition. The views are plain keys. The seller
// flat fee and its keys were retired when the buyer started paying the fleet's quote.

/**
 * See the fleet-selection models, the active model per delivery method and the reliability score
 * of each fleet (delivery models, package 3).
 */
export const SHIPPING_FLEET_SELECTION_VIEW = definePermission('shipping', {
  key: 'shipping.fleet-selection.view',
  scope: 'platform',
  protected: false,
});

/**
 * Create and edit fleet-selection models, choose the active model per delivery method and set the
 * reliability score of a fleet. It decides which provider carries every order and what it costs,
 * so it is a protected platform key.
 */
export const SHIPPING_FLEET_SELECTION_MANAGE = definePermission('shipping', {
  key: 'shipping.fleet-selection.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the delivery settings of the Market (the methods on, the same-day cut-off, the scheduled
 * days and window, the margin) and the methods each seller supports (delivery models, package 4).
 */
export const SHIPPING_DELIVERY_SETTINGS_VIEW = definePermission('shipping', {
  key: 'shipping.delivery-settings.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the delivery settings of the Market and the delivery methods of a seller. It decides
 * which ways every buyer can have an order delivered and what the delivery costs on top of the
 * fleet's quote, so it is a protected platform key.
 */
export const SHIPPING_DELIVERY_SETTINGS_MANAGE = definePermission('shipping', {
  key: 'shipping.delivery-settings.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See where each seller order's real-time carrier delivery stands: the fleet that carries it, its
 * progress, the carrier's last status code, when the platform recorded the last change, and
 * whether proof of delivery exists (the admin Shipments list). Never the carrier reference or the
 * tracking link. A plain platform key: the Market comes from the caller's context, not the key.
 */
export const SHIPPING_CARRIER_DELIVERY_VIEW = definePermission('shipping', {
  key: 'shipping.carrier-delivery.view',
  scope: 'platform',
  protected: false,
});

/**
 * See the invoices fleets sent the platform, each line's match and what it differs by (delivery cost
 * report, phase 3). It shows what the platform pays each fleet, so the default Viewer role does not
 * hold it.
 */
export const SHIPPING_COURIER_INVOICE_VIEW = definePermission('shipping', {
  key: 'shipping.courier-invoice.view',
  scope: 'platform',
  protected: false,
});

/**
 * Add a fleet's invoice file and decide on its lines. What is confirmed becomes the confirmed cost
 * of each delivery in the reports, so it is a protected platform key. Every use case that asks for
 * it asks for {@link SHIPPING_COURIER_INVOICE_VIEW} too.
 */
export const SHIPPING_COURIER_INVOICE_MANAGE = definePermission('shipping', {
  key: 'shipping.courier-invoice.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Share a saved filter of a courier invoice list with every admin of the Market (and manage one that
 * somebody else shared). Unprotected; also needs `shipping.courier-invoice.view`.
 */
export const SHIPPING_SAVED_FILTER_SHARE = definePermission('shipping', {
  key: 'shipping.saved-filter.share',
  scope: 'platform',
  protected: false,
});

export const SHIPPING_PERMISSIONS = declarePermissions('shipping', [
  SHIPPING_CARRIER_DELIVERY_VIEW,
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
  SHIPPING_DELIVERY_SETTINGS_MANAGE,
  SHIPPING_DELIVERY_SETTINGS_VIEW,
  SHIPPING_FLEET_SELECTION_MANAGE,
  SHIPPING_FLEET_SELECTION_VIEW,
  SHIPPING_SAVED_FILTER_SHARE,
]);
