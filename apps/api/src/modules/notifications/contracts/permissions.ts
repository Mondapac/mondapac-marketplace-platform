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

/** See the automatic emails to customers, their switches, times and counts. Protected. */
export const NOTIFICATIONS_AUTOMATIC_MAIL_VIEW = definePermission('notifications', {
  key: 'notifications.automatic-mail.view',
  scope: 'platform',
  protected: true,
});

/** Switch an automatic email to customers on or off, and set when it goes out. Protected. */
export const NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE = definePermission('notifications', {
  key: 'notifications.automatic-mail.manage',
  scope: 'platform',
  protected: true,
});

/** See the texts of the emails, their drafts and their history. */
export const NOTIFICATIONS_MAIL_TEXT_VIEW = definePermission('notifications', {
  key: 'notifications.mail-text.view',
  scope: 'platform',
  protected: false,
});

/** Write the draft of an email's text. It changes nothing that is sent. */
export const NOTIFICATIONS_MAIL_TEXT_EDIT = definePermission('notifications', {
  key: 'notifications.mail-text.edit',
  scope: 'platform',
  protected: false,
});

/** Put an email's text in force, or every email back on its default. Protected. */
export const NOTIFICATIONS_MAIL_TEXT_PUBLISH = definePermission('notifications', {
  key: 'notifications.mail-text.publish',
  scope: 'platform',
  protected: true,
});

/**
 * See whether an address gets no mail because it bounced or complained, and let mail go to it again
 * (Settings › Email sending). Protected: a release undoes what protects how our mail is received.
 */
export const NOTIFICATIONS_MAIL_BLOCK_MANAGE = definePermission('notifications', {
  key: 'notifications.mail-block.manage',
  scope: 'platform',
  protected: true,
});

export const NOTIFICATIONS_PERMISSIONS = declarePermissions('notifications', [
  NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE,
  NOTIFICATIONS_AUTOMATIC_MAIL_VIEW,
  NOTIFICATIONS_CUSTOMER_CART_REMINDER_VIEW,
  NOTIFICATIONS_MAIL_BLOCK_MANAGE,
  NOTIFICATIONS_MAIL_TEXT_EDIT,
  NOTIFICATIONS_MAIL_TEXT_PUBLISH,
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_SUPPORT_CONTACT_MANAGE,
  NOTIFICATIONS_SUPPORT_CONTACT_VIEW,
]);
