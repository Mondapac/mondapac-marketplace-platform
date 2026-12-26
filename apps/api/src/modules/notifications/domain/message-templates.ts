// The texts of the messages of `notifications` that have no typed parts yet, kept as data (Phase 6
// package 4). Every mail to customers that this module sends is made of typed parts in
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
  | 'offer-queue-backlog-alert'
  | 'seo-indexing-changed'
  | 'mail-text-changed'
  | 'campaign-push-sample';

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
  'offer-queue-backlog-alert': 'account',
  'seo-indexing-changed': 'account',
  'mail-text-changed': 'security',
  'campaign-push-sample': 'account',
};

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

/** Whether a text has every slot of the English one: a footer without its link is no footer. */
const keepsSlots = (english: string, text: string): boolean =>
  (english.match(/\{\w+\}/gu) ?? []).every((slot) => text.includes(slot));

/** The slots that the layout turns into a link, only as "Label: value" on a line of their own. */
const LINK_SLOTS: Partial<Readonly<Record<TemplateId, readonly string[]>>> = {
  'marketing-footer': ['unsubscribeUrl', 'contactEmail'],
};

/**
 * Whether each link stands as the layout reads it: under the `--` line (`readMailText`), after a label
 * without control characters (`footerLineHtml` in render-mail.ts).
 */
function keepsLinks(id: TemplateId, text: string): boolean {
  const lines = text.split(/\r\n?|\n/u).map((line) => line.trim());
  const footer = lines.includes('--') ? lines.slice(lines.indexOf('--') + 1) : [];
  return (LINK_SLOTS[id] ?? []).every((slot) => {
    const link = new RegExp(
      `^[^{}\\p{Cc}\\p{Zl}\\p{Zp}]*[^{}\\s\\p{Cc}](?:: +|： *)\\{${slot}\\}$`,
      'u',
    );
    return footer.some((line) => link.test(line));
  });
}

/** Whether a template is written in the buyer's language when it gets these texts. */
export const isTranslated = (id: TemplateId, translated: TranslatedTexts | undefined): boolean =>
  translatedFor(id, translated) !== null;

/**
 * The translated text of a template, or null: a text is used only when its body is there with every
 * slot (a link on a line the layout can read) and, for a template that has a subject, its subject too, so one mail never mixes two languages.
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
  if (body === undefined || !keepsSlots(TEMPLATES[id].en.body, body)) return null;
  if (body.trim() === '' || !keepsLinks(id, body)) return null;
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
