// The texts of the messages of `notifications` that have no typed parts yet, kept as data (Phase 6
// package 4). The customer's order mails, cart reminders and review requests are typed parts in
// platform/mail/texts/parts (docs/modules/notifications/mail-texts.md); the others follow. A template
// is a plain string with `{name}` slots; a value is filled in one pass, so a value that itself
// holds `{name}` is never expanded again. Texts are written per language; a Market's locale
// picks the language (exact locale, then its language part, then English), so a new language is
// a new entry here and no change to the flows. Plain text: no template carries markup; the mail
// transport lays every text out by the email standard (docs/design/email-standard.md). Each
// template names its family (TEMPLATE_FAMILY).

export type TemplateId =
  | 'seller-new-order'
  | 'seller-order-disputed'
  | 'seller-first-product-live'
  | 'seller-no-product-yet'
  | 'marketing-footer'
  | 'welcome'
  | 'welcome-offer'
  | 'coupon-ending'
  | 'coupons-ending'
  | 'win-back'
  | 'offer-queue-backlog-alert'
  | 'seo-indexing-changed'
  | 'mail-text-changed'
  | 'campaign-push-sample'
  | 'points-change';

/**
 * The family of the Mondapac email standard v1.0 (section 3) each mail belongs to: the pill of its
 * HTML part. Seller and admin mails are `account` (the standard: no Marketing for them).
 */
export type MessageFamily = 'account' | 'security' | 'order' | 'refund' | 'cancelled' | 'marketing';

export const TEMPLATE_FAMILY: Readonly<Record<TemplateId, MessageFamily>> = {
  'seller-new-order': 'account',
  'seller-order-disputed': 'account',
  'seller-first-product-live': 'account',
  'seller-no-product-yet': 'account',
  'marketing-footer': 'marketing',
  welcome: 'marketing',
  'welcome-offer': 'marketing',
  'coupon-ending': 'marketing',
  'coupons-ending': 'marketing',
  'win-back': 'marketing',
  'offer-queue-backlog-alert': 'account',
  'seo-indexing-changed': 'account',
  'mail-text-changed': 'security',
  'campaign-push-sample': 'account',
  'points-change': 'account',
};

/** Mails to buyers whose family alone does not say so: their texts are translated too. */
export const BUYER_ACCOUNT_TEMPLATES: readonly TemplateId[] = ['points-change'];

/**
 * The rows of the `points-change` mail (marketing plan R20), one for each thing that gets worse. Keyed
 * `notifications.points-change.<row>` for the translators; `points-change-mail.ts` picks and fills them.
 */
export const POINTS_CHANGE_ROWS = {
  everyone: 'All buyers',
  except: 'All buyers except {plans}',
  'older-plan': 'An older plan',
  'older-plans': 'older plans',
  below: '{who}, orders under {to}',
  from: '{who}, orders of {from} or more',
  between: '{who}, orders of {from} or more and under {to}',
  rate: '{who}: {after} points for every {unit} instead of {before}',
  'rate-one': '{who}: 1 point for every {unit} instead of {before}',
  coupon: '{amount} off',
  'coupon-over': '{amount} off over {least}',
  delivery: 'Free delivery',
  'delivery-over': 'Free delivery over {least}',
  credit: '{amount} of store credit',
  plan: '{months} months of {plan}',
  'plan-one': '1 month of {plan}',
  removed: '{reward}: no longer offered',
  dearer: '{reward}: {after} points instead of {before}',
  becomes: '{after} instead of {before}',
  days: '{reward}: use it within {after} days instead of {before}',
  month: '{reward}: at most {after} times a month',
  'month-one': '{reward}: at most once a month',
  year: '{reward}: at most {after} times a year',
  'year-one': '{reward}: at most once a year',
  deliveries: '{reward}: free deliveries a month: {after}',
  'deliveries-plan': '{reward}: free deliveries as in the plan',
  life: 'Points end after {after} months without a purchase instead of {before}',
  'life-one': 'Points end after 1 month without a purchase instead of {before}',
} as const satisfies Readonly<Record<string, string>>;
export type PointsChangeRow = keyof typeof POINTS_CHANGE_ROWS;

export interface TemplateText {
  /** Absent for a channel without a subject. */
  readonly subject?: string;
  readonly body: string;
}

/** Keyed by language tag; `en` is the language every Market can fall back to. */
type TemplateSet = Readonly<Record<string, TemplateText>> & { readonly en: TemplateText };

const lines = (...rows: string[]): string => rows.join('\n');

const TEMPLATES: Readonly<Record<TemplateId, TemplateSet>> = {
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
  // Seller sign-up PR 3.4: once per seller, when the first Offer after the approval goes on sale.
  'seller-first-product-live': {
    en: {
      subject: 'Your first product is live on Mondapac',
      body: lines(
        'Your first product is live',
        '',
        'Customers can now find it on Mondapac.{product}',
        '',
        "Keep your stock up to date, because customers can only order what you have in stock. We'll email you when you get an order.",
        '',
        'Open your seller panel (you will be asked to sign in):',
        '{panelUrl}',
        '',
        'This email is about your seller account. A customer account with the same email is separate.',
        '',
      ),
    },
  },
  // Seller sign-up PR 3.4: one reminder, a week after the approval, to a seller without a product.
  'seller-no-product-yet': {
    en: {
      subject: 'Add your first product on Mondapac',
      body: lines(
        'Add your first product',
        '',
        "Your store is approved, but it has no products yet. Customers can't buy from you until your first product is live.",
        '',
        "Add a product in your seller panel and submit it for review. After we approve it, you'll see a notification in your panel, not an email. Come back then and submit its offer, so it can go on sale.",
        '',
        'This is the only reminder we send about this.',
        '',
        'Open your seller panel (you will be asked to sign in):',
        '{panelUrl}',
        '',
        'This email is about your seller account. A customer account with the same email is separate.',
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
  // The automatic emails (marketing plan PR 5.4), marketing mails: the marketing footer is appended.
  // Welcome, once, soon after a customer first agrees to offers and before their first order. The
  // second one goes to a customer who gets the Market's first-order discount; a row whose slot has
  // no value is left out (automatic-mail.ts).
  welcome: {
    en: {
      subject: 'Welcome to Mondapac',
      body: lines(
        'Welcome to Mondapac',
        '',
        'Thank you for choosing to hear from us. On Mondapac you can shop from different local sellers and pay for everything in one order.',
        'We will email you now and then about offers. You can stop at any time.',
        '',
        'Start shopping:',
        '{shopUrl}',
        '',
      ),
    },
  },
  'welcome-offer': {
    en: {
      subject: 'Welcome to Mondapac: a discount on your first order',
      body: lines(
        'Welcome to Mondapac',
        '',
        'Thank you for choosing to hear from us. You can get a discount on your first order. There is no code to enter: if your order qualifies, we take it off at checkout.',
        '',
        'First order discount: {discount}',
        'Minimum spend: {minimum}',
        'Maximum discount: {cap}',
        '',
        'This offer can change or end at any time. Checkout shows the discount you get.',
        '',
        'Start shopping:',
        '{shopUrl}',
        '',
      ),
    },
  },
  // Up to three days before a coupon in the customer's account ends; the second one when several
  // do. No code, shop or amount: they are on the Rewards page, after sign-in.
  'coupon-ending': {
    en: {
      subject: 'A coupon in your account ends soon',
      body: lines(
        'A coupon in your account ends soon',
        '',
        'You still have time to use it.',
        '',
        'Ends: {endsAt}',
        '',
        'A coupon can have a minimum spend, or be only for some shops or products. The details are in your account.',
        '',
        'See your coupons (you will be asked to sign in):',
        '{rewardsUrl}',
        '',
      ),
    },
  },
  'coupons-ending': {
    en: {
      subject: 'Coupons in your account end soon',
      body: lines(
        'Coupons in your account end soon',
        '',
        'You still have time to use them.',
        '',
        'Coupons ending soon: {count}',
        'First one ends: {endsAt}',
        '',
        'A coupon can have a minimum spend, or be only for some shops or products. The details are in your account.',
        '',
        'See your coupons (you will be asked to sign in):',
        '{rewardsUrl}',
        '',
      ),
    },
  },
  // Once, 60 days after the last order. It names no order and no product.
  'win-back': {
    en: {
      subject: 'It has been a while',
      body: lines(
        'It has been a while',
        '',
        'It has been some time since your last order on Mondapac. Have a look at what our sellers offer now.',
        'If something was not right last time, please tell us. Our contact address is at the end of this email.',
        '',
        'Start shopping:',
        '{shopUrl}',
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
  'seo-indexing-changed': {
    en: {
      subject: 'Search engine listing turned {state} ({marketId})',
      body: lines(
        'Search engine listing turned {state}',
        '',
        '{summary}',
        '',
        'Market: {marketId}',
        'SEO settings version: {version}',
        '',
        'In the admin panel, open Settings > Storefront > SEO. Its history shows who made the change.',
        '',
        'You get this email because you can change the search engine settings in this Market.',
        'If you did not expect this change, check it with your team now.',
        '',
      ),
    },
  },
  // Email texts plan PR 1.1: view-only in the panel, so that nobody can disarm it.
  'mail-text-changed': {
    en: {
      subject: 'The text of an email changed ({marketId})',
      body: lines(
        'The text of an email changed',
        '',
        '{summary}',
        '',
        'Email: {emails}',
        'Changed by: {changedBy}',
        'When: {at}',
        'Market: {marketId}',
        '',
        'In the admin panel, the history of the email shows the words before and after.',
        '',
        'If nobody in your team meant this change, put the email back on its default text now, and check who can publish email texts. If it was made with your account and not by you, change your password and sign out your other devices at once.',
        '',
        'You get this email because you can publish email texts in this Market.',
        '',
      ),
    },
  },
  // Marketing plan PR 5.5: an admin looks at the texts of a phone notification before customers get
  // it. A mail, because an admin has no device of the buyer site.
  'campaign-push-sample': {
    en: {
      subject: '[Test] Phone notification: {title}',
      body: lines(
        'Your phone notification',
        '',
        'Customers will see this text on their phone or computer.',
        '',
        'Language: {language}',
        'Title: {title}',
        'Text: {body}',
        '',
        'Open the page: {pageUrl}',
        '',
        'You get this email because you asked for a test of a campaign notification. No customer got it.',
        '',
      ),
    },
  },
  // Marketing plan R20: a change of the points program that takes something away from buyers, told
  // before it starts (owner's text, 25 December 2026). `rows` says only what gets worse.
  'points-change': {
    en: {
      subject: 'Your {name} points will change',
      body: lines(
        'Your {name} points will change',
        '',
        'Some rules of {name} change on {day}. This is what changes for you:',
        '',
        '{rows}',
        '',
        'Until then nothing changes. You can use your points as before.',
        '',
        'See your points (you will be asked to sign in):',
        '{pointsUrl}',
        '',
      ),
    },
  },
};

export interface RenderedMessage {
  readonly subject: string;
  readonly text: string;
  readonly family: MessageFamily;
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

/**
 * Reviewed texts of a Published language by manifest key (`notifications.<id>.subject|body`), as
 * `languages` serves them (ADR-0057 decision 6, language module phase 9).
 */
export type TranslatedTexts = Readonly<Record<string, string>>;

/** Whether a template is written in the buyer's language when it gets these texts. */
export const isTranslated = (id: TemplateId, translated: TranslatedTexts | undefined): boolean =>
  translatedFor(id, translated) !== null;

/**
 * The translated text of a template, or null: a text is used only when its body is there and, for
 * a template that has a subject, its subject too, so one mail never mixes two languages.
 */
function translatedFor(
  id: TemplateId,
  translated: TranslatedTexts | undefined,
): TemplateText | null {
  if (translated === undefined) return null;
  const own = (part: string): string | undefined =>
    Object.hasOwn(translated, `notifications.${id}.${part}`)
      ? translated[`notifications.${id}.${part}`]
      : undefined;
  const body = own('body');
  if (body === undefined || body.trim() === '') return null;
  if (TEMPLATES[id].en.subject === undefined) return { body };
  const subject = own('subject');
  // A subject is one line whatever a translator typed: no line break can reach the mail header.
  const oneLine = subject?.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return oneLine === undefined || oneLine === '' ? null : { subject: oneLine, body };
}

export function renderTemplate(
  id: TemplateId,
  locale: string,
  values: Readonly<Record<string, string>>,
  translated?: TranslatedTexts,
): RenderedMessage {
  const found = translatedFor(id, translated) ?? templateFor(id, locale);
  return {
    subject: fill(found.subject ?? '', values),
    text: fill(found.body, values),
    family: TEMPLATE_FAMILY[id],
  };
}
