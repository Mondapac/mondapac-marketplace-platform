// The texts of the messages of `notifications` that have no typed parts yet, kept as data (Phase 6
// package 4): a mail that nobody edits, a test and the shared footer. Every other mail of this module is made
// of typed parts in platform/mail/texts (docs/modules/notifications/mail-texts.md). A template
// is a plain string with `{name}` slots; a value is filled in one pass, so a value that itself
// holds `{name}` is never expanded again. Texts are written per language; a Market's locale
// picks the language (exact locale, then its language part, then English), so a new language is
// a new entry here and no change to the flows. Plain text: no template carries markup; the mail
// transport lays every text out by the email standard (docs/design/email-standard.md). Each
// template names its family (TEMPLATE_FAMILY).

export type TemplateId = 'marketing-footer' | 'mail-text-changed' | 'campaign-push-sample';

/**
 * The family of the Mondapac email standard v1.0 (section 3) each mail belongs to: the pill of its
 * HTML part.
 */
export type MessageFamily = 'account' | 'security' | 'order' | 'refund' | 'cancelled' | 'marketing';

export const TEMPLATE_FAMILY: Readonly<Record<TemplateId, MessageFamily>> = {
  'marketing-footer': 'marketing',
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
