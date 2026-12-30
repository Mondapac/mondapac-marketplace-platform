// The customer's order mails as typed parts (email texts plan PR 0.1). Data only: this file may
// import types and nothing else (mail-parts.ts says why). A text here is what a buyer reads: it
// changes only with the owner's OK. Each part's translation key is `<mail id>.<part id>`.
import type { MailPart, MailTexts, TextPart } from '../mail-parts';

const subject = (text: string): TextPart => ({
  id: 'subject',
  type: 'subject',
  name: 'Subject',
  text,
  lock: null,
});
const heading = (text: string): TextPart => ({
  id: 'heading',
  type: 'heading',
  name: 'Heading',
  text,
  lock: null,
});
const opening = (text: string): TextPart => ({
  id: 'opening',
  type: 'paragraph',
  name: 'Opening text',
  text,
  lock: null,
});
const greeting = (text: string): TextPart => ({ ...opening(text), greeting: true });
const reference: MailPart = {
  id: 'reference',
  type: 'fact',
  name: 'Order reference',
  text: 'Order reference',
  value: 'reference',
  lock: 'data',
};
const items: MailPart = {
  id: 'items',
  type: 'items',
  name: 'Items',
  text: 'Items',
  value: 'items',
  lock: 'data',
};
const amount = (text: string, gap?: 'line'): MailPart => ({
  id: 'refunded',
  type: 'amount',
  name: 'Refunded amount',
  text,
  value: 'amount',
  lock: 'data',
  ...(gap === undefined ? {} : { gap }),
});
const refundNote: MailPart = {
  id: 'refund-note',
  type: 'amount-note',
  name: 'How the refund comes back',
  text: 'The refund goes back the way you paid: to your card, your store credit, or both. Your bank may take a few days.',
  lock: 'shared',
};
const otherSellers: MailPart = {
  id: 'other-sellers',
  type: 'info',
  name: "Other sellers' parts",
  text: 'If your order has other sellers, their parts go on as before.',
  lock: 'shared',
  gap: 'space',
};
const orderButton = (text = 'View your order'): readonly MailPart[] => [
  { id: 'button', type: 'button', name: 'Button', text, value: 'orderUrl', lock: null },
  {
    id: 'button-note',
    type: 'button-note',
    name: 'Sign-in note',
    text: 'you will be asked to sign in',
    lock: 'shared',
  },
];

/** The tax adviser's answer (26 Dec 2026): an order confirmation is never a tax invoice, and says so. */
const notATaxInvoice: MailPart = {
  id: 'not-a-tax-invoice',
  type: 'small-print',
  name: 'Not a tax invoice',
  text: 'This is not a tax invoice.',
  lock: 'condition',
};

const SAMPLES = {
  reference: 'MP-24F7-K9Q2',
  orderUrl: 'https://www.mondapac.com.au/account/orders/sample',
};
const SAMPLE_ITEMS = '- Saffron threads, 4 g x 1\n- Loose black tea, 500 g x 2';

const orderMail = (
  parts: readonly MailPart[],
  samples: Readonly<Record<string, string>> = {},
): MailTexts => ({ family: 'order', parts, samples: { ...SAMPLES, ...samples } });

const confirmation = (...middle: readonly MailPart[]): MailTexts =>
  orderMail(
    [
      subject('Order confirmation'),
      heading('Order confirmation'),
      ...middle,
      reference,
      items,
      ...orderButton(),
      notATaxInvoice,
    ],
    { items: SAMPLE_ITEMS },
  );

/** One seller's part was cancelled and refunded in full: the amount only, never a typed reason. */
const cancelledPart = (texts: { subject: string; opening: TextPart }): MailTexts => ({
  family: 'refund',
  parts: [
    subject(texts.subject),
    heading(texts.subject),
    texts.opening,
    reference,
    amount('Refunded in full', 'line'),
    refundNote,
    otherSellers,
    ...orderButton(),
  ],
  samples: { ...SAMPLES, amount: 'A$24.00' },
});

export const MAIL_PARTS = {
  'notifications.order-confirmation': confirmation(
    opening('Thank you. Your payment was received and your order is confirmed.'),
  ),
  // The Market accepts at payment: one mail confirms the payment and says the seller has the order.
  'notifications.order-confirmation-accepted': confirmation(
    opening(
      'Thank you. Your payment was received and your order is confirmed. The seller has accepted it and will start preparing it now.',
    ),
  ),
  // The Market needs each seller to accept: the buyer is told what happens next, and that the
  // money comes back in full if the seller does not.
  'notifications.order-confirmation-awaiting': confirmation(
    opening(
      'Thank you. Your payment was received. Each seller now has to accept its part of your order, and we will email you when it does.',
    ),
    {
      id: 'if-not-accepted',
      type: 'info',
      name: 'If a seller does not accept',
      text: 'If a seller cannot or does not accept in time, that part is cancelled and you are refunded in full. Until a seller marks its part ready, you can also cancel that part yourself from your order page.',
      lock: 'condition',
      gap: 'line',
    },
  ),
  // A seller accepted its part (the seller was asked to). Not sent when the order was accepted at
  // payment: the confirmation says so.
  'notifications.order-accepted': orderMail([
    subject('A seller accepted your order'),
    heading('A seller accepted your order'),
    greeting(
      'Good news: a seller has accepted its part of your order and is preparing it now. We will email you when it is ready.',
    ),
    reference,
    {
      id: 'cancel-until',
      type: 'info',
      name: 'How long it can be cancelled',
      text: 'Until the seller marks it ready you can still cancel that part from your order page.',
      lock: 'condition',
    },
    ...orderButton(),
  ]),
  // The seller said a delivered order (instant, same day or scheduled) is ready; the courier takes
  // it from here and the Shipped mail follows. Pickup has its own text.
  'notifications.order-ready': orderMail([
    subject('Your order is ready'),
    heading('Your order is ready'),
    greeting(
      'Good news: a seller has prepared part of your order. It is ready for the delivery partner to collect for your delivery. We will email you again when it is on its way.',
    ),
    reference,
    {
      id: 'no-more-cancelling',
      type: 'info',
      name: 'Cancelling and help',
      text: 'From now on this part can no longer be cancelled on the site. If you need help, use "Get help with this order".',
      lock: 'condition',
    },
    ...orderButton(),
  ]),
  // The seller said a pickup order is ready. The 4-digit pickup code is NOT in the mail: only the
  // signed-in buyer reads it, on the order page (pickup-code.ts), so a forwarded or read mail
  // cannot hand the goods to someone else. The shop's address is not in it either (it may be a
  // home): the mail says where to find both.
  'notifications.order-ready-pickup': orderMail(
    [
      subject('Your order is ready for pickup'),
      heading('Your order is ready for pickup'),
      greeting('Good news: a seller has prepared part of your order and it is waiting for you.'),
      reference,
      {
        id: 'how-to-collect',
        type: 'paragraph',
        name: 'How to collect',
        text: 'Your pickup code and the pickup address are on your order page. Sign in, open the order and show the code to the seller when you collect it.',
        lock: null,
        keep: true,
      },
      {
        id: 'safety',
        type: 'security',
        name: 'Safety line',
        text: 'Do not share the code with anyone else.',
        lock: 'safety',
        gap: 'space',
      },
      // Left out where the platform does not cancel an uncollected part.
      {
        id: 'collect-by',
        type: 'info',
        name: 'Until when to collect it',
        text: 'Please collect it by {collectBy}. After that we cancel this part and refund you in full.',
        lock: 'condition',
        slots: { allowed: ['collectBy'], required: ['collectBy'] },
        optional: true,
      },
      ...orderButton('View your order, pickup code and address'),
    ],
    { collectBy: 'Friday 1 January 2027 at 3:00 pm AEST' },
  ),
  'notifications.order-shipped': orderMail(
    [
      subject('Shipped'),
      heading('Shipped'),
      greeting('Good news: a seller has shipped part of your order.'),
      reference,
      {
        id: 'carrier',
        type: 'fact',
        name: 'Carrier',
        text: 'Carrier',
        value: 'carrier',
        lock: 'data',
        gap: 'line',
      },
      {
        id: 'tracking-number',
        type: 'fact',
        name: 'Tracking number',
        text: 'Tracking number',
        value: 'trackingNumber',
        lock: 'data',
        gap: 'line',
        optional: true,
      },
      // The fleet's own tracking page (`httpsLink` checks it): above the order button.
      {
        id: 'tracking-link',
        type: 'button',
        name: 'Tracking button',
        text: 'Track your delivery',
        value: 'trackingUrl',
        lock: null,
        gap: 'line',
        optional: true,
        inline: true,
        tracking: true,
      },
      ...orderButton(),
    ],
    {
      carrier: 'Australia Post',
      trackingNumber: 'AP1234567890',
      trackingUrl: 'https://carrier.example/track/AP1234567890',
    },
  ),
  // Order detail decision 6: the seller marked units unavailable before the order was ready and
  // they were refunded at once. The amount and unit count only: no product, seller or card data.
  'notifications.item-unavailable-refund': {
    family: 'refund',
    parts: [
      subject('Part of your order is unavailable'),
      heading('Part of your order is unavailable'),
      greeting('Sorry: a seller could not supply part of your order, so we have refunded it.'),
      reference,
      {
        id: 'units',
        type: 'fact',
        name: 'Items not supplied',
        text: 'Items not supplied',
        value: 'units',
        lock: 'data',
        gap: 'line',
      },
      amount('Refunded', 'line'),
      refundNote,
      ...orderButton(),
    ],
    samples: { ...SAMPLES, units: '2', amount: 'A$24.00' },
  },
  // An admin refunded part of an order. The amount and the reason's plain words only.
  'notifications.order-refunded': {
    family: 'refund',
    parts: [
      subject('Your refund'),
      heading('Your refund'),
      {
        ...opening('We have refunded part of your order. Reason: {reason}.'),
        slots: { allowed: ['reason'], required: ['reason'] },
      },
      reference,
      amount('Refunded', 'line'),
      refundNote,
      ...orderButton(),
    ],
    samples: { ...SAMPLES, reason: 'an item was damaged', amount: 'A$24.00' },
  },
  'notifications.part-rejected': cancelledPart({
    subject: 'A seller could not take part of your order',
    opening: greeting(
      'Sorry: a seller could not fill part of your order, so that part was cancelled.',
    ),
  }),
  'notifications.part-expired': cancelledPart({
    subject: 'Part of your order was cancelled',
    opening: greeting(
      'Sorry: a seller did not answer in time, so its part of your order was cancelled.',
    ),
  }),
  'notifications.part-not-ready': cancelledPart({
    subject: 'Part of your order was cancelled',
    opening: greeting(
      'Sorry: a seller did not get its part of your order ready in time, so that part was cancelled.',
    ),
  }),
  'notifications.part-not-collected': cancelledPart({
    subject: 'Part of your order was cancelled',
    opening: opening(
      'Your pickup order was not collected from the shop in time, so that part was cancelled.',
    ),
  }),
  'notifications.part-cancelled-by-customer': cancelledPart({
    subject: 'You cancelled part of your order',
    opening: opening('As you asked, that part of your order was cancelled.'),
  }),
  // An admin cancelled the order and refunded all of it.
  'notifications.order-cancelled': {
    family: 'cancelled',
    parts: [
      subject('Your order was cancelled'),
      heading('Your order was cancelled'),
      opening('Your order has been cancelled and refunded in full.'),
      reference,
      amount('Refunded', 'line'),
      refundNote,
      ...orderButton(),
    ],
    samples: { ...SAMPLES, amount: 'A$24.00' },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;
