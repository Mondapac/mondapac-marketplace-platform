// Public contracts of the notifications module (ADR-0008): the permission keys and audit actions.
// Other modules may import only what this file exports, through ../index.ts.
export { NOTIFICATIONS_AUDIT_ACTIONS } from '../domain/audit';
export {
  NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE,
  NOTIFICATIONS_AUTOMATIC_MAIL_VIEW,
  NOTIFICATIONS_CUSTOMER_CART_REMINDER_VIEW,
  NOTIFICATIONS_MAIL_TEXT_EDIT,
  NOTIFICATIONS_MAIL_TEXT_PUBLISH,
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_PERMISSIONS,
  NOTIFICATIONS_SUPPORT_CONTACT_MANAGE,
  NOTIFICATIONS_SUPPORT_CONTACT_VIEW,
} from './permissions';
export {
  NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP,
  NOTIFICATIONS_MAIL_TEXT_PUBLISH_STEP_UP,
  NOTIFICATIONS_MAIL_TEXT_RETURN_STEP_UP,
  NOTIFICATIONS_STEP_UP_ACTIONS,
} from './step-up';
export { MailTextChangedEvent } from '../domain/events';
export { SUPPORT_CONTACT_FACADE, type SupportContactFacade } from './support-contact.facade';
export {
  CUSTOMER_REMINDERS_FACADE,
  type AdminCartReminderSent,
  type AdminCartRemindersRequest,
  type CustomerRemindersFacade,
} from './customer-reminders.facade';
export {
  BUYER_ORDER_MAIL_KINDS,
  NOTIFICATIONS_ORDER_MAILS_FACADE,
  type BuyerOrderMailKind,
  type BuyerOrderMails,
  type OrderMailsFacade,
} from './order-mails.facade';
