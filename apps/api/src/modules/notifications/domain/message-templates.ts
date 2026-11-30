// The texts of every message `notifications` sends, kept as data (Phase 6 package 4). A template
// is a plain string with `{name}` slots; a value is filled in one pass, so a value that itself
// holds `{name}` is never expanded again. Texts are written per language; a Market's locale
// picks the language (exact locale, then its language part, then English), so a new language is
// a new entry here and no change to the flows. Plain text only: no template carries markup.

export type TemplateId =
  | 'order-confirmation'
  | 'seller-new-order'
  | 'seller-order-disputed'
  | 'order-shipped'
  | 'item-unavailable-refund'
  | 'order-ready-pickup'
  | 'order-refunded'
  | 'part-rejected'
  | 'part-expired'
  | 'part-not-ready'
  | 'part-cancelled-by-customer'
  | 'order-cancelled'
  | 'marketing-footer'
  | 'cart-reminder-first'
  | 'cart-reminder-second'
  | 'offer-queue-backlog-alert';

export interface TemplateText {
  /** Absent for a channel without a subject. */
  readonly subject?: string;
  readonly body: string;
}

/** Keyed by language tag; `en` is the language every Market can fall back to. */
type TemplateSet = Readonly<Record<string, TemplateText>> & { readonly en: TemplateText };

const lines = (...rows: string[]): string => rows.join('\n');

const TEMPLATES: Readonly<Record<TemplateId, TemplateSet>> = {
  'order-confirmation': {
    en: {
      subject: 'Order confirmation',
      body: lines(
        'Order confirmation',
        '',
        'Thank you. Your payment was received and your order is confirmed.',
        '',
        'Order reference: {reference}',
        '',
        'Items:',
        '{items}',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  'seller-new-order': {
    en: {
      subject: 'New order',
      body: lines(
        'New order',
        '',
        'You have a new paid order to prepare.',
        '',
        'Order reference: {reference}',
        '',
        'Items:',
        '{items}',
        '',
        'Open your seller panel to see the order and record the shipment.',
        '',
      ),
    },
  },
  // Package 8b: the seller is told a payment of its order was disputed. Nothing of the dispute
  // is in it: no reason, amount, card or buyer data.
  'seller-order-disputed': {
    en: {
      subject: 'Payment dispute on an order',
      body: lines(
        'Payment dispute',
        '',
        'A payment on order {reference} was disputed. Your share of this order is on hold until the dispute is closed.',
        '',
        'Open your seller panel to see the order.',
        '',
      ),
    },
  },
  'order-shipped': {
    en: {
      subject: 'Shipped',
      body: lines(
        'Shipped',
        '',
        'Good news: a seller has shipped part of your order.',
        '',
        'Order reference: {reference}',
        'Carrier: {carrier}{tracking}',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // Order detail decision 6: the seller marked units unavailable before the order was ready and
  // they were refunded at once. The amount and unit count only: no product, seller or card data.
  'item-unavailable-refund': {
    en: {
      subject: 'Part of your order is unavailable',
      body: lines(
        'Part of your order is unavailable',
        '',
        'Sorry: a seller could not supply part of your order, so we have refunded it.',
        '',
        'Order reference: {reference}',
        'Items not supplied: {units}',
        'Refunded: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // The seller said a pickup order is ready. The 4-digit pickup code is NOT in the mail: only the
  // signed-in buyer reads it, on the order page (pickup-code.ts), so a forwarded or read mail
  // cannot hand the goods to someone else.
  'order-ready-pickup': {
    en: {
      subject: 'Your order is ready for pickup',
      body: lines(
        'Your order is ready for pickup',
        '',
        'Good news: a seller has prepared part of your order and it is waiting for you.',
        '',
        'Order reference: {reference}',
        '',
        'Your pickup code is on your order page. Sign in, open the order and show the code to the seller when you collect it. Do not share the code with anyone else.',
        '',
        'View your order and pickup code (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // Seller accept flow, phase 4: one seller's part was cancelled and refunded in full. The amount
  // only: no reason text the seller typed, no card or seller data.
  'part-rejected': {
    en: {
      subject: 'A seller could not take part of your order',
      body: lines(
        'A seller could not take part of your order',
        '',
        'Sorry: a seller could not fill part of your order, so that part was cancelled.',
        '',
        'Order reference: {reference}',
        'Refunded in full: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it. If your order has other sellers, their parts go on as before.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  'part-expired': {
    en: {
      subject: 'Part of your order was cancelled',
      body: lines(
        'Part of your order was cancelled',
        '',
        'Sorry: a seller did not answer in time, so its part of your order was cancelled.',
        '',
        'Order reference: {reference}',
        'Refunded in full: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it. If your order has other sellers, their parts go on as before.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  'part-not-ready': {
    en: {
      subject: 'Part of your order was cancelled',
      body: lines(
        'Part of your order was cancelled',
        '',
        'Sorry: a seller did not get its part of your order ready in time, so that part was cancelled.',
        '',
        'Order reference: {reference}',
        'Refunded in full: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it. If your order has other sellers, their parts go on as before.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  'part-cancelled-by-customer': {
    en: {
      subject: 'You cancelled part of your order',
      body: lines(
        'You cancelled part of your order',
        '',
        'As you asked, that part of your order was cancelled.',
        '',
        'Order reference: {reference}',
        'Refunded in full: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it. If your order has other sellers, their parts go on as before.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // An admin refunded part of an order. The amount and the reason's plain words only.
  'order-refunded': {
    en: {
      subject: 'Your refund',
      body: lines(
        'Your refund',
        '',
        'We have refunded part of your order. Reason: {reason}.',
        '',
        'Order reference: {reference}',
        'Refunded: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // An admin cancelled the order and refunded all of it.
  'order-cancelled': {
    en: {
      subject: 'Your order was cancelled',
      body: lines(
        'Your order was cancelled',
        '',
        'Your order has been cancelled and refunded in full.',
        '',
        'Order reference: {reference}',
        'Refunded: {amount}',
        '',
        'The refund goes back to the card you paid with. Your bank may take a few days to show it.',
        '',
        'View your order (you will be asked to sign in):',
        '{orderUrl}',
        '',
      ),
    },
  },
  // Below every marketing mail (Spam Act 2003): who sends it, how to reach them, and a working
  // unsubscribe link. No subject: it is appended to the mail's own text.
  'marketing-footer': {
    en: {
      body: lines(
        '',
        '--',
        'You receive this email because you agreed to marketing email from {senderName}.',
        'Unsubscribe at any time: {unsubscribeUrl}',
        'Contact us: {contactEmail}',
      ),
    },
  },
  // The abandoned-cart email (personalization 1c), a marketing mail: the marketing footer is
  // appended. Only a count and the cart page link: no product, price or name.
  'cart-reminder-first': {
    en: {
      subject: 'You left something in your cart',
      body: lines(
        'Your cart is waiting',
        '',
        'Items in your cart: {lineCount}',
        'They are not reserved, and prices and stock may change.',
        '',
        'View your cart (you will be asked to sign in):',
        '{cartUrl}',
        '',
      ),
    },
  },
  'cart-reminder-second': {
    en: {
      subject: 'Your cart is still waiting',
      body: lines(
        'Still thinking it over?',
        '',
        'Items in your cart: {lineCount}',
        'This is our last reminder about this cart.',
        '',
        'View your cart (you will be asked to sign in):',
        '{cartUrl}',
        '',
      ),
    },
  },
  // Risk-based Offer approval, slice 8b: the admins who work the Offer review queue are told it
  // is behind. Counts only: no seller, Offer or product data, and no link (the admin opens the
  // queue in the panel).
  'offer-queue-backlog-alert': {
    en: {
      subject: 'Offer review queue is behind ({marketId}): {headline}',
      body: lines(
        'Offer review queue is behind',
        '',
        '{summary}',
        '',
        'Market: {marketId}',
        'Offers waiting: {count}',
        'Oldest Offer has waited: {hours}',
        '',
        'In the admin panel, open Catalogue requests and choose the Offers tab.',
        '',
        'You get this email because you can approve Offers in this Market.',
        'You get one email each time the queue goes past a limit. The next one comes only after the queue is back within both limits in Settings > Catalogue > Offer review > Queue alert.',
        'Business hours are Monday to Friday, Market time.',
        '',
      ),
    },
  },
};

export interface RenderedMessage {
  readonly subject: string;
  readonly text: string;
}

/** The text for a locale: exact tag, then its language part (`en-AU` -> `en`), then English. */
export function templateFor(id: TemplateId, locale: string): TemplateText {
  const set = TEMPLATES[id];
  const own = (tag: string): TemplateText | undefined =>
    Object.hasOwn(set, tag) ? set[tag] : undefined;
  return own(locale) ?? own(locale.split('-')[0] ?? '') ?? set.en;
}

/** Fills `{name}` slots in one pass; an unknown slot stays visible so a test catches it. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (slot, key: string) => values[key] ?? slot);
}

export function renderTemplate(
  id: TemplateId,
  locale: string,
  values: Readonly<Record<string, string>>,
): RenderedMessage {
  const found = templateFor(id, locale);
  return { subject: fill(found.subject ?? '', values), text: fill(found.body, values) };
}
