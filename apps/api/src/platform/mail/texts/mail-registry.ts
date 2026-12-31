import type { MailFamily } from '../layout/email-tokens';
import type { MailTexts } from './mail-parts';
import {
  MAIL_PARTS as PANEL_ACCOUNT_MAILS,
  STATE_PARTS as PANEL_ACCOUNT_STATES,
} from './english-parts/account-mails';
import { MAIL_PARTS as ACCOUNT_MAILS } from './parts/account-mails';
import { MAIL_PARTS as CATALOG_MAILS } from './english-parts/catalog-mails';
import { MAIL_PARTS as CERTIFICATE_MAILS } from './english-parts/certificate-mails';
import { MAIL_PARTS as NOTIFICATION_MAILS } from './english-parts/notification-mails';
import {
  MAIL_PARTS as STORE_MAILS,
  STATE_PARTS as STORE_STATES,
} from './english-parts/store-mails';
import { MAIL_PARTS as AUTOMATIC_MAILS } from './parts/automatic-mails';
import { MAIL_PARTS as CREDIT_MAILS } from './parts/credit-mails';
import { MAIL_PARTS as LEGAL_MAILS } from './parts/legal-mails';
import { MAIL_PARTS as ORDER_MAILS } from './parts/order-mails';
import { MAIL_PARTS as POINTS_MAILS } from './parts/points-mails';
import { MAIL_PARTS as REMINDER_MAILS } from './parts/reminder-mails';

// The one list of every mail the platform sends (email texts plan PR 0.1): who gets it, when, what it
// is about, its states and, for the mails that have them, its typed parts. `MailMessage.mail` takes
// only an id of this file, so a mail that is not listed does not compile; test/email-standard.spec.ts
// proves the other way round, that every listed mail is really composed somewhere.
//
// The list holds data and no module's code: `identity`, `languages` and `notifications` all read it.
// A mail's id is also the start of the translation keys of its texts.

export type MailRecipient = 'customer' | 'seller' | 'admin' | 'agent' | 'support';
export type MailTopic =
  | 'order'
  | 'refund'
  | 'cart'
  | 'reviews'
  | 'offers'
  | 'points'
  | 'security'
  | 'account'
  | 'products'
  | 'certificates'
  | 'operations';

/** A version of a mail that says something else, by what happened. */
export interface MailState {
  readonly id: string;
  readonly sentWhen: string;
  /** Its own typed parts, when the mail has them. */
  readonly texts?: MailTexts;
}

export interface MailDefinition {
  /** What people call the mail, in the panel. */
  readonly name: string;
  readonly recipient: MailRecipient;
  readonly topic: MailTopic;
  /** Completes "Sent …". */
  readonly sentWhen: string;
  readonly family: MailFamily;
  /**
   * `view-only`: nobody ever edits its text. The security mails of admins: whoever takes over an
   * admin's account must not be able to disarm the warnings about it.
   */
  readonly access: 'editable' | 'view-only';
  /**
   * `fixed`: an edit neither adds nor leaves out a paragraph, because the mail holds a link that signs in,
   * speaks of somebody else's attempt, tells about an account, says what a certificate counts for, tells about
   * an application, where we give no reason and no answer time, or holds a sentence that a paragraph beside it
   * could undo (a payment on hold, a change nobody expected). A mail with the topic `security` never does.
   */
  readonly paragraphs?: 'fixed';
  /** Absent: the mail always says the same. */
  readonly states?: readonly MailState[];
  /**
   * Null: the mail has no typed parts yet, and its layout is read from its plain text; or each of its
   * states has its own. Ask {@link mailTextsOf}.
   */
  readonly texts: MailTexts | null;
}

type Base = Omit<MailDefinition, 'family' | 'access' | 'texts'> &
  Partial<Pick<MailDefinition, 'family' | 'access'>>;

/** A mail without typed parts yet. */
const plain = (base: Base): MailDefinition => ({
  family: 'account',
  access: 'editable',
  ...base,
  texts: null,
});

/** A mail with typed parts: they hold its family. */
const typed = (
  texts: MailTexts,
  base: Omit<Base, 'family' | 'recipient'> & Partial<Pick<Base, 'recipient'>>,
): MailDefinition => ({
  access: 'editable',
  recipient: 'customer',
  ...base,
  family: texts.family,
  texts,
});
const sellerTyped = (texts: MailTexts, base: Omit<Base, 'family' | 'recipient'>) =>
  typed(texts, { ...base, recipient: 'seller' });
/** A certificate mail of `certification`. */
const certificate = (texts: MailTexts, base: Pick<Base, 'name' | 'sentWhen'>) =>
  sellerTyped(texts, { ...base, topic: 'certificates', paragraphs: 'fixed' });

const seller = (base: Omit<Base, 'recipient'>) => plain({ recipient: 'seller', ...base });
/** What every security mail of an admin is. */
const ADMIN_SECURITY = { recipient: 'admin', topic: 'security', access: 'view-only' } as const;
const adminSecurity = (texts: MailTexts, base: Pick<Base, 'name' | 'sentWhen'>) =>
  typed(texts, { ...ADMIN_SECURITY, ...base });

const secondFactorStates = (
  texts: Readonly<Record<'replaced' | 'reset' | 'locked', MailTexts>>,
): readonly MailState[] => [
  {
    id: 'replaced',
    sentWhen: 'when two-step sign-in moved to another device',
    texts: texts.replaced,
  },
  { id: 'reset', sentWhen: 'when two-step sign-in was turned off', texts: texts.reset },
  { id: 'locked', sentWhen: 'when too many wrong codes locked the sign-in', texts: texts.locked },
];

export const MAILS = {
  // ---- customers: orders ----
  'notifications.order-confirmation': typed(ORDER_MAILS['notifications.order-confirmation'], {
    name: 'Order confirmation',
    topic: 'order',
    sentWhen: 'when the payment is received and only some parts are accepted yet',
  }),
  'notifications.order-confirmation-accepted': typed(
    ORDER_MAILS['notifications.order-confirmation-accepted'],
    {
      name: 'Order confirmation, accepted at once',
      topic: 'order',
      sentWhen: 'when the payment is received and every seller accepts at payment',
    },
  ),
  'notifications.order-confirmation-awaiting': typed(
    ORDER_MAILS['notifications.order-confirmation-awaiting'],
    {
      name: 'Order confirmation, sellers still to accept',
      topic: 'order',
      sentWhen: 'when the payment is received and each seller still has to accept',
    },
  ),
  'notifications.order-accepted': typed(ORDER_MAILS['notifications.order-accepted'], {
    name: 'Order accepted',
    topic: 'order',
    sentWhen: 'when a seller accepts its part of an order',
  }),
  'notifications.order-ready': typed(ORDER_MAILS['notifications.order-ready'], {
    name: 'Ready for delivery',
    topic: 'order',
    sentWhen: 'when a seller marks a delivery order ready',
  }),
  'notifications.order-ready-pickup': typed(ORDER_MAILS['notifications.order-ready-pickup'], {
    name: 'Ready for pickup',
    topic: 'order',
    sentWhen: 'when a seller marks a pickup order ready',
  }),
  'notifications.order-shipped': typed(ORDER_MAILS['notifications.order-shipped'], {
    name: 'Shipped',
    topic: 'order',
    sentWhen: 'when a seller records the shipment of its part',
  }),
  // ---- customers: refunds ----
  'notifications.item-unavailable-refund': typed(
    ORDER_MAILS['notifications.item-unavailable-refund'],
    {
      name: 'Item unavailable, refunded',
      topic: 'refund',
      sentWhen: 'when units a seller could not supply are refunded',
    },
  ),
  'notifications.order-refunded': typed(ORDER_MAILS['notifications.order-refunded'], {
    name: 'Order refunded',
    topic: 'refund',
    sentWhen: 'when support refunds part of an order',
  }),
  'notifications.part-rejected': typed(ORDER_MAILS['notifications.part-rejected'], {
    name: 'Part rejected by the seller',
    topic: 'refund',
    sentWhen: 'when a seller rejects its part and it is refunded',
  }),
  'notifications.part-expired': typed(ORDER_MAILS['notifications.part-expired'], {
    name: 'Part not answered in time',
    topic: 'refund',
    sentWhen: 'when a seller does not answer in time and the part is refunded',
  }),
  'notifications.part-not-ready': typed(ORDER_MAILS['notifications.part-not-ready'], {
    name: 'Part not ready in time',
    topic: 'refund',
    sentWhen: 'when a seller does not get its part ready in time and it is refunded',
  }),
  'notifications.part-not-collected': typed(ORDER_MAILS['notifications.part-not-collected'], {
    name: 'Pickup not collected',
    topic: 'refund',
    sentWhen: 'when a pickup order is not collected in time and is refunded',
  }),
  'notifications.part-cancelled-by-customer': typed(
    ORDER_MAILS['notifications.part-cancelled-by-customer'],
    {
      name: 'Part cancelled by the customer',
      topic: 'refund',
      sentWhen: 'when the customer cancels a part and it is refunded',
    },
  ),
  'notifications.order-cancelled': typed(ORDER_MAILS['notifications.order-cancelled'], {
    name: 'Order cancelled',
    topic: 'refund',
    sentWhen: 'when support cancels an order and refunds all of it',
  }),
  // ---- customers: reminders, reviews, offers and points ----
  'notifications.cart-reminder-first': typed(REMINDER_MAILS['notifications.cart-reminder-first'], {
    name: 'Cart reminder',
    topic: 'cart',
    sentWhen: 'when a customer leaves items in the cart',
  }),
  'notifications.cart-reminder-second': typed(
    REMINDER_MAILS['notifications.cart-reminder-second'],
    {
      name: 'Last cart reminder',
      topic: 'cart',
      sentWhen: 'when the items are still in the cart some days after the first reminder',
    },
  ),
  'notifications.review-request-first': typed(
    REMINDER_MAILS['notifications.review-request-first'],
    {
      name: 'Review request',
      topic: 'reviews',
      sentWhen: 'a couple of days after an order was delivered',
    },
  ),
  'notifications.review-request-second': typed(
    REMINDER_MAILS['notifications.review-request-second'],
    {
      name: 'Last review request',
      topic: 'reviews',
      sentWhen: 'a week after an order was delivered, when there is no review yet',
    },
  ),
  'notifications.welcome': typed(AUTOMATIC_MAILS['notifications.welcome'], {
    name: 'Welcome',
    topic: 'offers',
    sentWhen: 'soon after a customer first agrees to offers',
  }),
  'notifications.welcome-offer': typed(AUTOMATIC_MAILS['notifications.welcome-offer'], {
    name: 'Welcome with a first-order discount',
    topic: 'offers',
    sentWhen: 'soon after a customer who gets the first-order discount agrees to offers',
  }),
  'notifications.coupon-ending': typed(AUTOMATIC_MAILS['notifications.coupon-ending'], {
    name: 'Coupon ends soon',
    topic: 'offers',
    sentWhen: 'before a coupon of the customer ends, at the time set in Automatic emails',
  }),
  'notifications.coupons-ending': typed(AUTOMATIC_MAILS['notifications.coupons-ending'], {
    name: 'Coupons end soon',
    topic: 'offers',
    sentWhen: 'before several coupons of the customer end, at the time set in Automatic emails',
  }),
  'notifications.win-back': typed(AUTOMATIC_MAILS['notifications.win-back'], {
    name: 'It has been a while',
    topic: 'offers',
    sentWhen: 'once, the number of days after the last order set in Automatic emails',
  }),
  'notifications.points-change': typed(POINTS_MAILS['notifications.points-change'], {
    name: 'Points program changes',
    topic: 'points',
    sentWhen: 'before a change of the points program that takes something away',
  }),
  'notifications.points-ending': typed(POINTS_MAILS['notifications.points-ending'], {
    name: 'Points about to end',
    topic: 'points',
    sentWhen: 'about 30 days and 7 days before unused points end',
  }),
  // ---- customers: account and security ----
  'notifications.terms-change': typed(LEGAL_MAILS['notifications.terms-change'], {
    name: 'New Terms of use',
    topic: 'account',
    sentWhen: 'after a new version of the Terms of use is published, when the rule for it says so',
  }),
  'notifications.credit-settled': typed(CREDIT_MAILS['notifications.credit-settled'], {
    name: 'Store credit settled',
    topic: 'account',
    paragraphs: 'fixed',
    sentWhen:
      'when an admin settled all the store credit of a customer before the account is deleted',
  }),
  'notifications.credit-taken-back': typed(CREDIT_MAILS['notifications.credit-taken-back'], {
    name: 'Store credit taken back',
    topic: 'account',
    paragraphs: 'fixed',
    sentWhen: 'when an admin took back store credit from a customer, a mistake or after misuse',
  }),
  'identity.mail.confirm-email.customer': typed(
    ACCOUNT_MAILS['identity.mail.confirm-email.customer'],
    {
      name: 'Confirm email',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a customer signs up with an email and password',
    },
  ),
  'identity.mail.existing-account.customer': typed(
    ACCOUNT_MAILS['identity.mail.existing-account.customer'],
    {
      name: 'Account already exists',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when somebody signs up with the email of an existing customer account',
    },
  ),
  'identity.mail.sign-in-code.customer': typed(
    ACCOUNT_MAILS['identity.mail.sign-in-code.customer'],
    {
      name: 'Sign-in code',
      topic: 'security',
      sentWhen: 'when a customer asks for a sign-in code',
    },
  ),
  'identity.mail.credit-confirmation-code.customer': typed(
    ACCOUNT_MAILS['identity.mail.credit-confirmation-code.customer'],
    {
      name: 'Store credit code',
      topic: 'security',
      sentWhen: 'when a customer has to confirm before spending store credit',
    },
  ),
  'identity.mail.reset-password.customer': typed(
    ACCOUNT_MAILS['identity.mail.reset-password.customer'],
    {
      name: 'Reset password',
      topic: 'security',
      sentWhen: 'when a customer asks to reset the password',
    },
  ),
  'identity.mail.password-changed.customer': typed(
    ACCOUNT_MAILS['identity.mail.password-changed.customer'],
    {
      name: 'Password changed',
      topic: 'security',
      sentWhen: 'when the password of a customer account was changed',
    },
  ),
  'identity.mail.confirm-email-change.customer': typed(
    ACCOUNT_MAILS['identity.mail.confirm-email-change.customer'],
    {
      name: 'Confirm the new email',
      topic: 'security',
      sentWhen: 'to the new address, when a change of the sign-in email was asked for',
    },
  ),
  'identity.mail.email-change-requested.customer': typed(
    ACCOUNT_MAILS['identity.mail.email-change-requested.customer'],
    {
      name: 'Email change requested',
      topic: 'security',
      sentWhen: 'to the current address, when a change of the sign-in email was asked for',
    },
  ),
  'identity.mail.email-changed.customer': typed(
    ACCOUNT_MAILS['identity.mail.email-changed.customer'],
    {
      name: 'Email changed',
      topic: 'security',
      sentWhen: 'to the previous address, when the sign-in email was changed',
    },
  ),
  // ---- sellers: account and security ----
  'identity.mail.confirm-email.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.confirm-email.seller'],
    {
      name: 'Confirm email',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a seller signs up',
    },
  ),
  'identity.mail.seller-sign-up-code.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-sign-up-code.seller'],
    {
      name: 'Sign-up code',
      topic: 'security',
      sentWhen: 'when somebody starts to create a seller account',
    },
  ),
  'identity.mail.existing-account.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.existing-account.seller'],
    {
      name: 'Account already exists',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when somebody signs up with the email of an existing seller account',
    },
  ),
  'identity.mail.welcome.seller': seller({
    name: 'Welcome',
    topic: 'account',
    paragraphs: 'fixed',
    sentWhen: 'when a new seller confirms the email',
    states: [
      {
        id: 'approval',
        sentWhen: 'when the seller still needs approval',
        texts: PANEL_ACCOUNT_STATES['identity.mail.welcome.seller'].approval,
      },
      {
        id: 'no-approval',
        sentWhen: 'when the seller needs no approval',
        texts: PANEL_ACCOUNT_STATES['identity.mail.welcome.seller']['no-approval'],
      },
    ],
  }),
  'identity.mail.reset-password.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.reset-password.seller'],
    {
      name: 'Reset password',
      topic: 'security',
      sentWhen: 'when a seller asks to reset the password',
    },
  ),
  'identity.mail.password-changed.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.password-changed.seller'],
    {
      name: 'Password changed',
      topic: 'security',
      sentWhen: 'when the password of a seller account was changed',
    },
  ),
  'identity.mail.other-sessions-signed-out.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.other-sessions-signed-out.seller'],
    {
      name: 'Other devices signed out',
      topic: 'security',
      sentWhen: 'when a seller signs out all other devices',
    },
  ),
  'identity.mail.second-factor-changed.seller': seller({
    name: 'Two-step sign-in changed',
    topic: 'security',
    sentWhen: 'when two-step sign-in of a seller account changes',
    states: secondFactorStates(PANEL_ACCOUNT_STATES['identity.mail.second-factor-changed.seller']),
  }),
  'identity.mail.confirm-second-factor-reset.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.confirm-second-factor-reset.seller'],
    {
      name: 'Confirm turning off two-step sign-in',
      topic: 'security',
      sentWhen: 'when an admin starts to turn off two-step sign-in of a seller owner',
    },
  ),
  'identity.mail.invitation.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.invitation.seller'],
    {
      name: 'Invitation to sell',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when an admin invites a seller',
    },
  ),
  'identity.mail.staff-invitation.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.staff-invitation.seller'],
    {
      name: 'Invitation to a team',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a seller invites somebody to its team',
    },
  ),
  'identity.mail.seller-approved.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-approved.seller'],
    {
      name: 'Store approved',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a seller application is approved',
    },
  ),
  'identity.mail.seller-rejected.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-rejected.seller'],
    {
      name: 'Application needs changes',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a seller application is sent back with a reason',
    },
  ),
  'identity.mail.seller-suspended.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-suspended.seller'],
    {
      name: 'Account suspended',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a seller account is suspended',
    },
  ),
  'identity.mail.seller-reinstated.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-reinstated.seller'],
    {
      name: 'Account active again',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a suspended seller account is active again',
    },
  ),
  'identity.mail.seller-reapply-allowed.seller': sellerTyped(
    PANEL_ACCOUNT_MAILS['identity.mail.seller-reapply-allowed.seller'],
    {
      name: 'One more application allowed',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when an admin lets a refused seller submit the application once more',
    },
  ),
  'sellers.application-receipt': seller({
    name: 'Application received',
    topic: 'account',
    sentWhen: 'when a seller submits the application',
    paragraphs: 'fixed',
    states: [
      {
        id: 'first',
        sentWhen: 'when the application is submitted for the first time',
        texts: STORE_STATES['sellers.application-receipt'].first,
      },
      {
        id: 'again',
        sentWhen: 'when the application is submitted again',
        texts: STORE_STATES['sellers.application-receipt'].again,
      },
    ],
  }),
  'sellers.tax-difference': seller({
    name: 'GST status differs from the register',
    topic: 'account',
    sentWhen: 'when a check of the business register shows another GST status than the seller gave',
    paragraphs: 'fixed',
    states: [
      {
        id: 'warns',
        sentWhen: 'when buyers can still buy from the store',
        texts: STORE_STATES['sellers.tax-difference'].warns,
      },
      {
        id: 'may-close',
        sentWhen: 'when the store closes for buying if it is not settled by the date',
        texts: STORE_STATES['sellers.tax-difference']['may-close'],
      },
      {
        id: 'closed',
        sentWhen: 'when buyers cannot buy from the store already',
        texts: STORE_STATES['sellers.tax-difference'].closed,
      },
    ],
  }),
  'sellers.changes-requested': sellerTyped(STORE_MAILS['sellers.changes-requested'], {
    name: 'Changes needed in the application',
    topic: 'account',
    sentWhen: 'when an admin asks for changes in an application',
    paragraphs: 'fixed',
  }),
  'sellers.application-reminder': seller({
    name: 'Reminder: unfinished application',
    topic: 'account',
    sentWhen: 'when an application was started and not submitted, at most 3 times',
    paragraphs: 'fixed',
    states: [
      {
        id: 'unfinished',
        sentWhen:
          '1, 3 and 7 days after the last work, or when an admin sends it, while details are missing',
        texts: STORE_STATES['sellers.application-reminder'].unfinished,
      },
      {
        id: 'ready',
        sentWhen: 'at the same times, when every detail is there but nothing was submitted',
        texts: STORE_STATES['sellers.application-reminder'].ready,
      },
    ],
  }),
  'sellers.seller-terms': seller({
    name: 'New Seller terms to accept',
    topic: 'account',
    sentWhen: 'when a seller has to accept a new version of the Seller terms',
    paragraphs: 'fixed',
    states: [
      {
        id: 'asked',
        sentWhen: 'when a new version is published and sales do not depend on it',
        texts: STORE_STATES['sellers.seller-terms'].asked,
      },
      {
        id: 'asked-stops',
        sentWhen: 'when a new version is published and sales stop without an acceptance',
        texts: STORE_STATES['sellers.seller-terms']['asked-stops'],
      },
      {
        id: 'asked-while-stopped',
        sentWhen: 'when another version is published while the sales are stopped',
        texts: STORE_STATES['sellers.seller-terms']['asked-while-stopped'],
      },
      {
        id: 'reminder',
        sentWhen: 'some days before the last day, when sales do not depend on it',
        texts: STORE_STATES['sellers.seller-terms'].reminder,
      },
      {
        id: 'reminder-stops',
        sentWhen: 'some days before the sales stop',
        texts: STORE_STATES['sellers.seller-terms']['reminder-stops'],
      },
      {
        id: 'stopped',
        sentWhen: 'when the days are over and the sales have stopped',
        texts: STORE_STATES['sellers.seller-terms'].stopped,
      },
    ],
  }),
  'sellers.payout-account': seller({
    name: 'Payout account missing',
    topic: 'account',
    sentWhen: 'when a seller has paid orders and no payout account',
    paragraphs: 'fixed',
    states: [
      {
        id: 'asked',
        sentWhen: 'after the first paid order, when sales do not depend on it',
        texts: STORE_STATES['sellers.payout-account'].asked,
      },
      {
        id: 'asked-stops',
        sentWhen: 'after the first paid order, when sales stop without a payout account',
        texts: STORE_STATES['sellers.payout-account']['asked-stops'],
      },
      {
        id: 'reminder',
        sentWhen: 'some days before the last day, when sales do not depend on it',
        texts: STORE_STATES['sellers.payout-account'].reminder,
      },
      {
        id: 'reminder-stops',
        sentWhen: 'some days before the sales stop',
        texts: STORE_STATES['sellers.payout-account']['reminder-stops'],
      },
      {
        id: 'stopped',
        sentWhen: 'when the days are over and the sales have stopped',
        texts: STORE_STATES['sellers.payout-account'].stopped,
      },
      {
        id: 'review',
        sentWhen: 'when a person starts to review the case',
        texts: STORE_STATES['sellers.payout-account'].review,
      },
    ],
  }),
  'sellers.activity-request.approved': sellerTyped(
    STORE_MAILS['sellers.activity-request.approved'],
    {
      name: 'Business activity change approved',
      topic: 'account',
      sentWhen: 'when an admin approves a change of business activity',
    },
  ),
  'sellers.activity-request.turned-down': sellerTyped(
    STORE_MAILS['sellers.activity-request.turned-down'],
    {
      name: 'Business activity change turned down',
      topic: 'account',
      sentWhen: 'when an admin turns down a change of business activity',
    },
  ),
  'sellers.ai-access-enabled': sellerTyped(STORE_MAILS['sellers.ai-access-enabled'], {
    name: 'Write with AI available',
    topic: 'account',
    sentWhen: 'when an admin turns on Write with AI for a seller',
  }),
  'sellers.area-waiting-confirm': sellerTyped(STORE_MAILS['sellers.area-waiting-confirm'], {
    name: 'Waiting list: confirm the email',
    topic: 'account',
    sentWhen: 'when someone asks to hear when their area opens to sellers',
    paragraphs: 'fixed',
  }),
  'sellers.area-open': sellerTyped(STORE_MAILS['sellers.area-open'], {
    name: 'Waiting list: your area is open',
    topic: 'account',
    sentWhen: 'when an area on the waiting list opens to sellers',
    paragraphs: 'fixed',
  }),
  // ---- sellers: orders ----
  'notifications.seller-new-order': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-new-order'],
    {
      name: 'New order',
      topic: 'order',
      sentWhen: 'when an order with its products is paid',
    },
  ),
  'notifications.seller-order-disputed': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-order-disputed'],
    {
      name: 'Payment dispute',
      topic: 'order',
      sentWhen: 'when a payment of one of its orders is disputed',
      paragraphs: 'fixed',
    },
  ),
  'notifications.seller-payout-account-changed': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-payout-account-changed'],
    {
      name: 'Payout account changed',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a bank account of the payout account changes or the account is closed',
    },
  ),
  'notifications.seller-payout-account-reminder': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-payout-account-reminder'],
    {
      name: 'Finish your payout account',
      topic: 'account',
      sentWhen: 'when an admin sends a reminder, at most once a day',
    },
  ),
  // ---- sellers: products ----
  'notifications.seller-first-product-live': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-first-product-live'],
    {
      name: 'First product live',
      topic: 'products',
      sentWhen: 'once, when its first product goes on sale',
    },
  ),
  'notifications.seller-no-product-yet': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-no-product-yet'],
    {
      name: 'Add your first product',
      topic: 'products',
      sentWhen: 'once, a week after the approval when there is no product yet',
    },
  ),
  'notifications.seller-commission-rate-change': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-commission-rate-change'],
    {
      name: 'Commission change',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: '30 days or more before the commission goes up',
    },
  ),
  'notifications.seller-commission-rate-kept': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-commission-rate-kept'],
    {
      name: 'Commission change cancelled',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a commission change the seller was told about is cancelled',
    },
  ),
  'notifications.seller-moved-products-commission-change': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-moved-products-commission-change'],
    {
      name: 'Commission change for moved products',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen:
        "when a seller's products were moved to a category with a higher commission, 30 days or more before it starts",
    },
  ),
  'notifications.seller-moved-products-commission-kept': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-moved-products-commission-kept'],
    {
      name: 'Commission change for moved products cancelled',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen:
        'when the commission change of moved products that the seller was told about will not happen',
    },
  ),
  'notifications.seller-category-commission-change': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-category-commission-change'],
    {
      name: 'Category commission change',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: '30 days or more before the commission in a category goes up',
    },
  ),
  'notifications.seller-category-commission-kept': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-category-commission-kept'],
    {
      name: 'Category commission change cancelled',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a category commission change the seller was told about is cancelled',
    },
  ),
  'notifications.seller-exclusive-commission-change': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-exclusive-commission-change'],
    {
      name: 'Exclusive customer commission change',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: '30 days or more before the commission for new exclusive customers gets worse',
    },
  ),
  'notifications.seller-exclusive-commission-kept': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-exclusive-commission-kept'],
    {
      name: 'Exclusive customer change cancelled',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a change for exclusive customers the seller was told about is cancelled',
    },
  ),
  'notifications.seller-payout-terms-change': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-payout-terms-change'],
    {
      name: 'Payout terms change',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: "30 days or more before one of the seller's payout terms gets worse",
    },
  ),
  'notifications.seller-payout-terms-kept': sellerTyped(
    NOTIFICATION_MAILS['notifications.seller-payout-terms-kept'],
    {
      name: 'Payout terms change cancelled',
      topic: 'account',
      paragraphs: 'fixed',
      sentWhen: 'when a payout terms change the seller was told about is cancelled',
    },
  ),
  'catalog.brand-proposal.approved': sellerTyped(CATALOG_MAILS['catalog.brand-proposal.approved'], {
    name: 'Brand approved',
    topic: 'products',
    sentWhen: 'when a brand the seller proposed is approved',
  }),
  'catalog.brand-proposal.turned-down': sellerTyped(
    CATALOG_MAILS['catalog.brand-proposal.turned-down'],
    {
      name: 'Brand not accepted',
      topic: 'products',
      sentWhen: 'when a brand the seller proposed is turned down',
    },
  ),
  'catalog.brand-proposal.merged': sellerTyped(CATALOG_MAILS['catalog.brand-proposal.merged'], {
    name: 'Brand joined with another',
    topic: 'products',
    sentWhen: 'when a brand the seller proposed is joined with a listed brand',
  }),
  'catalog.attribute-suggestion.approved': sellerTyped(
    CATALOG_MAILS['catalog.attribute-suggestion.approved'],
    {
      name: 'Suggested value added',
      topic: 'products',
      sentWhen: 'when an attribute value the seller suggested is added',
    },
  ),
  'catalog.attribute-suggestion.mapped': sellerTyped(
    CATALOG_MAILS['catalog.attribute-suggestion.mapped'],
    {
      name: 'Suggested value already covered',
      topic: 'products',
      sentWhen: 'when another value covers the one the seller suggested',
    },
  ),
  'catalog.attribute-suggestion.rejected': sellerTyped(
    CATALOG_MAILS['catalog.attribute-suggestion.rejected'],
    {
      name: 'Suggested value not added',
      topic: 'products',
      sentWhen: 'when an attribute value the seller suggested is turned down',
    },
  ),
  'catalog.topic-suggestion.approved': sellerTyped(
    CATALOG_MAILS['catalog.topic-suggestion.approved'],
    {
      name: 'Suggested tag added',
      topic: 'products',
      sentWhen: 'when a tag the seller suggested is added',
    },
  ),
  'catalog.topic-suggestion.mapped': sellerTyped(CATALOG_MAILS['catalog.topic-suggestion.mapped'], {
    name: 'Suggested tag already covered',
    topic: 'products',
    sentWhen: 'when another tag covers the one the seller suggested',
  }),
  'catalog.topic-suggestion.rejected': sellerTyped(
    CATALOG_MAILS['catalog.topic-suggestion.rejected'],
    {
      name: 'Suggested tag not added',
      topic: 'products',
      sentWhen: 'when a tag the seller suggested is turned down',
    },
  ),
  'catalog.variant-request.approved': sellerTyped(
    CATALOG_MAILS['catalog.variant-request.approved'],
    {
      name: 'Requested variant added',
      topic: 'products',
      sentWhen: 'when a variant the seller asked for is added',
    },
  ),
  'catalog.variant-request.mapped': sellerTyped(CATALOG_MAILS['catalog.variant-request.mapped'], {
    name: 'Requested variant already there',
    topic: 'products',
    sentWhen: 'when the product already has a variant that fits its request',
  }),
  'catalog.variant-request.declined': sellerTyped(
    CATALOG_MAILS['catalog.variant-request.declined'],
    {
      name: 'Requested variant not added',
      topic: 'products',
      sentWhen: 'when a variant the seller asked for is turned down',
    },
  ),
  'catalog.category-move': sellerTyped(CATALOG_MAILS['catalog.category-move'], {
    name: 'Product moved to another category',
    topic: 'products',
    sentWhen: 'when an admin moves its product to another category',
  }),
  'catalog.tax-correction': sellerTyped(CATALOG_MAILS['catalog.tax-correction'], {
    name: 'Tax category corrected',
    topic: 'products',
    sentWhen: 'when our team corrects the tax category of products of the seller',
  }),
  'catalog.missing-details': sellerTyped(CATALOG_MAILS['catalog.missing-details'], {
    name: 'Products with missing details',
    topic: 'products',
    sentWhen: 'when its products lack details buyers filter by',
  }),
  // ---- sellers: certificates ----
  'catalog.certificate-expiry': sellerTyped(CATALOG_MAILS['catalog.certificate-expiry'], {
    name: 'Products of an expiring certificate',
    topic: 'certificates',
    paragraphs: 'fixed',
    sentWhen: 'before a product certificate its products rely on ends',
  }),
  'certification.decision.approved': certificate(
    CERTIFICATE_MAILS['certification.decision.approved'],
    {
      name: 'Certificate approved',
      sentWhen: 'when its certificate is approved',
    },
  ),
  'certification.decision.changes-requested': certificate(
    CERTIFICATE_MAILS['certification.decision.changes-requested'],
    {
      name: 'Certificate needs changes',
      sentWhen: 'when a reviewer asks for changes to its certificate',
    },
  ),
  'certification.decision.declined': certificate(
    CERTIFICATE_MAILS['certification.decision.declined'],
    {
      name: 'Certificate not accepted',
      sentWhen: 'when its certificate is declined',
    },
  ),
  'certification.decision.revoked': certificate(
    CERTIFICATE_MAILS['certification.decision.revoked'],
    {
      name: 'Certificate revoked',
      sentWhen: 'when its approved certificate is revoked',
    },
  ),
  'certification.issuer-request.issuer-added': certificate(
    CERTIFICATE_MAILS['certification.issuer-request.issuer-added'],
    {
      name: 'Requested issuer listed',
      sentWhen: 'when an issuer the seller asked about is added',
    },
  ),
  'certification.issuer-request.not-accepted': certificate(
    CERTIFICATE_MAILS['certification.issuer-request.not-accepted'],
    {
      name: 'Requested issuer not listed',
      sentWhen: 'when an issuer the seller asked about cannot be added',
    },
  ),
  'certification.issuer-derecognised': certificate(
    CERTIFICATE_MAILS['certification.issuer-derecognised'],
    {
      name: 'Issuer no longer recognised',
      sentWhen: 'when the issuer of its certificate is no longer recognised',
    },
  ),
  'certification.expiry.warning': certificate(CERTIFICATE_MAILS['certification.expiry.warning'], {
    name: 'Certificate expires soon',
    sentWhen: 'some weeks before its certificate expires',
  }),
  'certification.expiry.expired': certificate(CERTIFICATE_MAILS['certification.expiry.expired'], {
    name: 'Certificate expired',
    sentWhen: 'when its certificate has expired',
  }),
  // ---- agents ----
  'identity.mail.invitation.agent': typed(PANEL_ACCOUNT_MAILS['identity.mail.invitation.agent'], {
    name: 'Invitation to become an agent',
    recipient: 'agent',
    topic: 'account',
    paragraphs: 'fixed',
    sentWhen: 'when an admin invites an agent',
  }),
  // ---- admins and support ----
  'identity.mail.reset-password.admin': adminSecurity(
    PANEL_ACCOUNT_MAILS['identity.mail.reset-password.admin'],
    {
      name: 'Reset password',
      sentWhen: 'when an admin asks to reset the password',
    },
  ),
  'identity.mail.password-changed.admin': adminSecurity(
    PANEL_ACCOUNT_MAILS['identity.mail.password-changed.admin'],
    {
      name: 'Password changed',
      sentWhen: 'when the password of an admin account was changed',
    },
  ),
  'identity.mail.other-sessions-signed-out.admin': adminSecurity(
    PANEL_ACCOUNT_MAILS['identity.mail.other-sessions-signed-out.admin'],
    {
      name: 'Other devices signed out',
      sentWhen: 'when an admin signs out all other devices',
    },
  ),
  'identity.mail.enrol-second-factor.admin': adminSecurity(
    PANEL_ACCOUNT_MAILS['identity.mail.enrol-second-factor.admin'],
    {
      name: 'Set up two-step sign-in',
      sentWhen: 'when an admin has to set up two-step sign-in again',
    },
  ),
  'identity.mail.invitation.admin': adminSecurity(
    PANEL_ACCOUNT_MAILS['identity.mail.invitation.admin'],
    {
      name: 'Invitation to the admin panel',
      sentWhen: 'when an admin invites another admin',
    },
  ),
  'identity.mail.second-factor-changed.admin': plain({
    ...ADMIN_SECURITY,
    name: 'Two-step sign-in changed',
    sentWhen: 'when two-step sign-in of an admin account changes',
    states: secondFactorStates(PANEL_ACCOUNT_STATES['identity.mail.second-factor-changed.admin']),
  }),
  'identity.mail.reviewer-notice.admin': typed(
    PANEL_ACCOUNT_MAILS['identity.mail.reviewer-notice.admin'],
    {
      name: 'Seller application waiting',
      recipient: 'admin',
      topic: 'operations',
      paragraphs: 'fixed',
      sentWhen: 'to the admins who may approve, when a seller submits an application',
    },
  ),
  'notifications.offer-queue-backlog-alert': typed(
    NOTIFICATION_MAILS['notifications.offer-queue-backlog-alert'],
    {
      recipient: 'admin',
      name: 'Offer review queue behind',
      topic: 'operations',
      sentWhen: 'to the admins who may approve Offers, when the queue goes past a limit',
    },
  ),
  'notifications.seo-indexing-changed': typed(
    NOTIFICATION_MAILS['notifications.seo-indexing-changed'],
    {
      recipient: 'admin',
      name: 'Search engine listing changed',
      topic: 'operations',
      sentWhen: 'when the listing in search engines is turned on or off',
      paragraphs: 'fixed',
    },
  ),
  'notifications.mail-text-changed': typed(NOTIFICATION_MAILS['notifications.mail-text-changed'], {
    ...ADMIN_SECURITY,
    name: 'Email text changed',
    sentWhen: 'to the admins who may publish email texts, when one of them changes a text',
  }),
  'notifications.email-sending-test': typed(
    NOTIFICATION_MAILS['notifications.email-sending-test'],
    {
      name: 'Test of email sending',
      recipient: 'admin',
      topic: 'operations',
      access: 'view-only',
      sentWhen: 'to an admin who presses Send test email in Settings, Email sending',
    },
  ),
  'notifications.support-message': typed(NOTIFICATION_MAILS['notifications.support-message'], {
    name: 'Message to support',
    recipient: 'support',
    topic: 'operations',
    sentWhen: 'when somebody writes to support from the site',
  }),
} as const satisfies Readonly<Record<string, MailDefinition>>;

/**
 * Mails that are sent and are not among {@link MAILS}, so not on the page where an admin edits
 * texts, each with the reason.
 */
export const OUTSIDE_MAILS = {
  'notifications.campaign-email': 'An admin writes its text in the campaign itself.',
  'notifications.campaign-push-sample':
    'A test tool: it shows an admin the phone notification of a campaign.',
  'security.alert': 'The technical team only; the event it is about writes the text.',
} as const satisfies Readonly<Record<string, string>>;

/** Texts that stand in several mails and are no mail of their own, with the reason. */
export const SHARED_MAIL_TEXTS = {
  'notifications.marketing-footer':
    'Locked: the Spam Act 2003 asks for the sender, a contact and a working unsubscribe link.',
} as const satisfies Readonly<Record<string, string>>;

export type RegisteredMailId = keyof typeof MAILS;
export type MailId = RegisteredMailId | keyof typeof OUTSIDE_MAILS;

/** The definition of a mail as the common type, whatever its id. */
export const mailDefinition = (id: RegisteredMailId): MailDefinition => MAILS[id];

const OUTSIDE_RECIPIENTS: Readonly<Record<keyof typeof OUTSIDE_MAILS, MailRecipient>> = {
  'notifications.campaign-email': 'customer',
  'notifications.campaign-push-sample': 'admin',
  'security.alert': 'support',
};

/** Who a mail goes to; it changes nothing of the mail and says who misses it when it bounces. */
export const mailRecipientOf = (id: MailId): MailRecipient =>
  Object.hasOwn(OUTSIDE_RECIPIENTS, id)
    ? OUTSIDE_RECIPIENTS[id as keyof typeof OUTSIDE_MAILS]
    : mailDefinition(id as RegisteredMailId).recipient;

/** The mails somebody waits for: a code or a link without which they cannot go on, and an invitation. */
const WAITED_FOR: ReadonlySet<MailId> = new Set<MailId>([
  'identity.mail.confirm-email.customer',
  'identity.mail.sign-in-code.customer',
  'identity.mail.credit-confirmation-code.customer',
  'identity.mail.reset-password.customer',
  'identity.mail.confirm-email-change.customer',
  'identity.mail.confirm-email.seller',
  'identity.mail.seller-sign-up-code.seller',
  'identity.mail.reset-password.seller',
  'identity.mail.confirm-second-factor-reset.seller',
  'identity.mail.reset-password.admin',
  'identity.mail.invitation.seller',
  'identity.mail.staff-invitation.seller',
  'identity.mail.invitation.agent',
]);

/**
 * A mail that somebody waits for, or that warns of a change to an account (every one with the topic
 * `security`): to miss it is worse than one more bounce. An address that bounced gets these again
 * after a day, all others only after half a year.
 */
export const isAwaitedMail = (id: MailId): boolean =>
  WAITED_FOR.has(id) ||
  (Object.hasOwn(MAILS, id) && mailDefinition(id as RegisteredMailId).topic === 'security');

const OFFERING_TOPICS: readonly MailTopic[] = ['cart', 'reviews', 'offers'];

/** A mail that nobody asked for and nobody misses: marketing, cart reminders and review requests. */
export const isOfferingMail = (id: MailId, family: MailFamily): boolean =>
  family === 'marketing' ||
  (Object.hasOwn(MAILS, id) &&
    OFFERING_TOPICS.includes(mailDefinition(id as RegisteredMailId).topic));

/** An id put together at run time, checked: null when no mail has it. */
export const registeredMailId = (id: string): RegisteredMailId | null =>
  Object.hasOwn(MAILS, id) ? (id as RegisteredMailId) : null;

/**
 * The mails with typed parts whose texts have translation keys: those to a customer. The account mails of
 * `identity` read them through `MAIL_TRANSLATIONS`.
 */
export const TRANSLATED_MAILS = {
  ...ORDER_MAILS,
  ...REMINDER_MAILS,
  ...AUTOMATIC_MAILS,
  ...POINTS_MAILS,
  ...CREDIT_MAILS,
  ...LEGAL_MAILS,
  ...ACCOUNT_MAILS,
} as const;
/** The mails that have typed parts and always say the same, with them. */
export const TYPED_MAILS = {
  ...TRANSLATED_MAILS,
  ...CATALOG_MAILS,
  ...CERTIFICATE_MAILS,
  ...NOTIFICATION_MAILS,
  ...STORE_MAILS,
  ...PANEL_ACCOUNT_MAILS,
} as const;
export type TypedMailId = keyof typeof TYPED_MAILS;

/** A mail that is composed from its parts: one text, or one for each of its states. */
export type MailWithPartsId =
  TypedMailId | keyof typeof STORE_STATES | keyof typeof PANEL_ACCOUNT_STATES;

/** The states of a mail; a single null for a mail without states. */
export const stateIdsOf = (id: RegisteredMailId): readonly (string | null)[] =>
  mailDefinition(id).states?.map((state) => state.id) ?? [null];

/** The typed parts of a mail in one of its states; null when it has no such state, or no parts. */
export function mailTextsOf(id: RegisteredMailId, stateId: string | null): MailTexts | null {
  const { states, texts } = mailDefinition(id);
  if (stateId === null) return states === undefined ? texts : null;
  const state = states?.find((candidate) => candidate.id === stateId);
  return state === undefined ? null : (state.texts ?? texts);
}

/** Every mail that is composed from its parts, in the order of the registry. */
export const MAILS_WITH_PARTS: readonly MailWithPartsId[] = (
  Object.keys(MAILS) as RegisteredMailId[]
).filter((id): id is MailWithPartsId =>
  stateIdsOf(id).every((stateId) => mailTextsOf(id, stateId) !== null),
);
