import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of notifications (support contact). The address is what customers and
// sellers are told to write to, so changing it is a protected platform key: only the Platform
// Administrator holds it by definition. Reading it is a plain key.

/** See the Market's support email address. */
export const NOTIFICATIONS_SUPPORT_CONTACT_VIEW = definePermission('notifications', {
  key: 'notifications.support-contact.view',
  scope: 'platform',
  protected: false,
});

/** Change the Market's support email address. */
export const NOTIFICATIONS_SUPPORT_CONTACT_MANAGE = definePermission('notifications', {
  key: 'notifications.support-contact.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See which abandoned-cart reminders one customer was sent (the cart change, the stage, when; kept
 * 30 days) on the customer page (customers management phase 2b). No mail content.
 */
export const NOTIFICATIONS_CUSTOMER_CART_REMINDER_VIEW = definePermission('notifications', {
  key: 'notifications.customer-cart-reminder.view',
  scope: 'platform',
  protected: false,
});

/** See the automatic emails to customers, their switches and counts. Protected. */
export const NOTIFICATIONS_AUTOMATIC_MAIL_VIEW = definePermission('notifications', {
  key: 'notifications.automatic-mail.view',
  scope: 'platform',
  protected: true,
});

/** Switch an automatic email to customers on or off. Protected. */
export const NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE = definePermission('notifications', {
  key: 'notifications.automatic-mail.manage',
  scope: 'platform',
  protected: true,
});

export const NOTIFICATIONS_PERMISSIONS = declarePermissions('notifications', [
  NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE,
  NOTIFICATIONS_AUTOMATIC_MAIL_VIEW,
  NOTIFICATIONS_CUSTOMER_CART_REMINDER_VIEW,
  NOTIFICATIONS_SUPPORT_CONTACT_MANAGE,
  NOTIFICATIONS_SUPPORT_CONTACT_VIEW,
]);
