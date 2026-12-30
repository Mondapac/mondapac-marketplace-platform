// The Translations super list of the admin panel (CMS › Translations; language module build phase
// 7). The routes are the API's `languages` module (ADR-0057): the list, its counts and export, and
// the save and approve writes of the translation store.

export const TRANSLATIONS_PATH = 'languages/admin/translation-list';
export const TRANSLATION_LANGUAGES_PATH = `${TRANSLATIONS_PATH}/languages`;
export const TRANSLATIONS_SAVE_PATH = 'languages/admin/translations/save';
export const TRANSLATIONS_APPROVE_PATH = 'languages/admin/translations/approve';
export const HUMAN_REVIEWED_PATH = 'languages/admin/translations/human-reviewed';
export const AI_DRAFT_PARTS_PATH = 'languages/admin/translations/ai-draft-parts';
export const AI_DRAFT_SAMPLE_PATH = 'languages/admin/translations/ai-draft-sample';
export const AI_DRAFTS_APPROVE_PATH = 'languages/admin/translations/approve-ai-drafts';
export const TRANSLATIONS_SAVED_KEY = 'admin.languages.translations';
export const TRANSLATIONS_HREF = '/content/translations';
export const LANGUAGE_COOKIE = 'translations-language';

export const TRANSLATION_EDIT_PERMISSION = 'languages.translation.edit';
export const TRANSLATION_APPROVE_PERMISSION = 'languages.translation.approve';

/** The built-in views; the first is the API's default. */
export const TRANSLATION_VIEWS = [
  'to-translate',
  'needs-approval',
  'english-changed',
  'human-review',
  'all',
  'my-edits',
] as const;
export type TranslationView = (typeof TRANSLATION_VIEWS)[number];

export const TRANSLATION_STATUSES = [
  'missing',
  'draft',
  'reviewed',
  'needs-approval',
  'changed',
  'obsolete',
] as const;
export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

/** Where a text is shown: the buyer site, an email, a storefront page or a panel (the Where filter). */
export const TRANSLATION_KINDS = ['site', 'email', 'page', 'admin', 'seller'] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

/** What the keys of a panel start with; the API's `PANEL_KEY_PREFIX`. */
const PANEL_KEY_PREFIX = /^(?:admin|seller)-panel\./;

export const isPanelKind = (kind: TranslationKind): kind is 'admin' | 'seller' =>
  kind === 'admin' || kind === 'seller';

export interface TranslationKey {
  readonly key: string;
  /** 0 when nothing is saved yet; sent back as `expectedVersion`. */
  readonly version: number;
}

/** Why an AI draft is read with more care: the marks of the draft tools and of the server's own checks. */
export const DRAFT_DOUBTS = [
  'glossary',
  'english-left',
  'length',
  'number',
  'certificate-name',
  'claim',
  'new-claim',
  'meaning',
  'not-compared',
] as const;
export type DraftDoubt = (typeof DRAFT_DOUBTS)[number];

/** Set for the draft of an AI that no person approved yet. The note is a model's: plain text only. */
export interface AiDraftMarks {
  readonly doubts: readonly DraftDoubt[];
  readonly note: string | null;
}

/** One row of the list: the keys that share an English text and a translation. */
export interface TranslationRow {
  readonly id: string;
  readonly keys: readonly TranslationKey[];
  readonly kind: TranslationKind;
  readonly areas: readonly string[];
  readonly english: string;
  readonly status: TranslationStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  readonly uses: number;
  readonly updatedAt: string | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
  /** A panel text with a claim word that its English does not have: a warning. */
  readonly newClaim: boolean;
  readonly aiDraft: AiDraftMarks | null;
  /** A specialist translator reads this AI text later. It stops nothing. */
  readonly needsHumanReview: boolean;
}

/** A language the page can work on: added to the Market and not its default language. */
export interface TranslationLanguage {
  readonly code: string;
  readonly englishName: string;
  readonly nativeName: string;
  readonly direction: 'ltr' | 'rtl';
  readonly state: 'draft' | 'published' | 'turned-off';
  /** Whole percent of the active keys that are Reviewed, when the page was read. */
  readonly percent: number;
  /** Texts with the flag "Needs human review". */
  readonly humanReview: number;
}

/**
 * The language a page opens with: the one of the address, else the one this admin used last (the
 * cookie), else the first. A code the Market does not have is passed over.
 */
export function languageToOpen(
  languages: readonly [TranslationLanguage, ...TranslationLanguage[]],
  asked: string | string[] | undefined,
  remembered: string | undefined,
): TranslationLanguage {
  const known = (code: string | undefined) => languages.find((language) => language.code === code);
  return known(Array.isArray(asked) ? asked[0] : asked) ?? known(remembered) ?? languages[0];
}

/** What a save or an approve answers for one key. */
export interface TranslationKeyAnswer {
  readonly row: {
    readonly key: string;
    readonly status: TranslationStatus;
    readonly text: string | null;
    readonly version: number;
    readonly mine: boolean;
    readonly approvableByYou: boolean;
    readonly newClaim: boolean;
    readonly aiDraft: AiDraftMarks | null;
    readonly needsHumanReview: boolean;
    readonly sensitive: boolean;
  };
}

/** The most texts of one "Mark as reviewed" call; the API's `HUMAN_REVIEWED_AT_ONCE`. */
export const HUMAN_REVIEWED_AT_ONCE = 100;

/** What "Mark as reviewed" answers. Skipped: the text changed meanwhile, or holds no flag any more. */
export interface HumanReviewedAnswer {
  readonly marked: number;
  readonly skipped: number;
}

/** What an approval of several keys answers. */
export interface TranslationsApprovedAnswer extends TranslationKeyAnswer {
  readonly rows: readonly TranslationKeyAnswer['row'][];
}

/** The start of the site texts that need two people; the API's `TWO_PEOPLE_KEY_PREFIXES`. */
const TWO_PEOPLE = /^(?:consent|cookies|review-policy)\./;

/** Whether a person reads this text by itself before the approval: a bulk approval leaves it out. */
export const isReadAlone = (
  row: Pick<TranslationRow, 'keys' | 'newClaim' | 'aiDraft' | 'kind' | 'sensitive'>,
): boolean =>
  row.newClaim ||
  row.aiDraft !== null ||
  // The protected sentences of the emails: each approval takes a two-step code.
  (row.kind === 'email' && row.sensitive) ||
  row.keys.some(({ key }) => TWO_PEOPLE.test(key));

/** "payment-button" becomes "Payment button", and "serviceAreas" "Service areas". */
export function humanize(segment: string): string {
  const spaced = segment
    .replace(/([a-z0-9])([A-Z])(?=[a-z])/g, (_, before: string, letter: string) => {
      return `${before} ${letter.toLowerCase()}`;
    })
    .replace(/[-_]+/g, ' ')
    .trim();
  return spaced === '' ? segment : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The area of a key and where it sits: `checkout.payment.button` is "Checkout", "Payment button".
 * The prefix of a panel key is no part of it: the row says which panel.
 */
export function placeOf(key: string): { readonly area: string; readonly where: string } {
  const [area = key, ...rest] = key.replace(PANEL_KEY_PREFIX, '').split('.');
  return { area: humanize(area), where: humanize(rest.join(' ')) };
}
