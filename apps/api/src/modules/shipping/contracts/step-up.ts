import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Confirming a courier's invoice: its accepted charges become the confirmed cost of the deliveries. */
export const SHIPPING_COURIER_INVOICE_CONFIRM_STEP_UP = 'shipping.courier-invoice.confirm';

/**
 * Voiding a confirmed courier invoice: its costs go back to the estimate. An invoice that was never
 * confirmed counts for nothing, so voiding it asks for no code.
 */
export const SHIPPING_COURIER_INVOICE_VOID_STEP_UP = 'shipping.courier-invoice.void';

/**
 * Entering the GST of a confirmed courier invoice from its paper: a figure of the platform's own GST
 * changes. The code opens one invoice at one version. An open invoice asks for none, because its
 * Confirm does.
 */
export const SHIPPING_COURIER_INVOICE_GST_STEP_UP = 'shipping.courier-invoice.enter-gst';

/** Changing a delivery limit: the code is given for one setting, one amount and the change it follows. */
export const SHIPPING_DELIVERY_LIMIT_CHANGE_STEP_UP = 'shipping.delivery-limit.change';
/** Cancelling a change of a delivery limit before its start: the code is given for that change. */
export const SHIPPING_DELIVERY_LIMIT_CANCEL_STEP_UP = 'shipping.delivery-limit.cancel';

/**
 * The step-up actions shipping owns: admin actions, always required, locked. Each code is spent in
 * the unit of the change (ADR-0018).
 */
export const SHIPPING_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: SHIPPING_DELIVERY_LIMIT_CHANGE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SHIPPING_DELIVERY_LIMIT_CANCEL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SHIPPING_COURIER_INVOICE_CONFIRM_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SHIPPING_COURIER_INVOICE_VOID_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SHIPPING_COURIER_INVOICE_GST_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
