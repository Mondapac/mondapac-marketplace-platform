import { err, hasClaimWord, hasClaimWordIn, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import {
  areaOf,
  checkTranslation,
  isHumanOnlyText,
  type Manifest,
  type ManifestKey,
} from '@mondapac/translation-kit';
import type { DraftDoubt, DraftErrorCode, TranslationProblem } from '@mondapac/translation-kit';
import { isSensitivePanelKey } from './panel-sensitive';

// The rules of the translation store (ADR-0057 decisions 8 and 9; language module design 6.1 and
// 6.2). Pure: no I/O. A translator saves a text; if the automatic checks pass it is `reviewed` at
// once and reaches its readers. Only sensitive texts (a claim word, or a legal page; in the panels
// the list of `panel-sensitive.ts`) wait for a second person. A text whose English changed, or whose
// key left the code, stops being shown.

/**
 * `draft`: saved as work in progress, never shown. `reviewed`: shown to buyers. `needs-approval`:
 * sensitive, waits for a second person, English is shown meanwhile. `changed`: the English moved
 * on after the text was written. `obsolete`: the key left the code. No row at all is Missing.
 */
export const TRANSLATION_STATUSES = [
  'draft',
  'reviewed',
  'needs-approval',
  'changed',
  'obsolete',
] as const;
export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

/** Who wrote a text: a person, or a model outside or inside the product (ADR-0068 decision 5). */
export const AUTHOR_KINDS = ['person', 'ai'] as const;

/** Where an AI draft comes from, and what the checks and its second reading doubt about it. */
export interface AiSource {
  readonly model: string;
  readonly run: string;
  readonly doubts: readonly DraftDoubt[];
  /** The doubts in words. Written by a model too: shown as plain text only. */
  readonly note: string | null;
}

/** What waits for one person: an AI draft that nobody edited or approved. */
export const isAiDraft = (row: {
  readonly status: TranslationListStatus;
  readonly ai: AiSource | null;
}): boolean => row.ai !== null && row.status === 'draft';

/** An AI text that no person approved, also after its English changed. */
export const isUnapprovedAi = (row: {
  readonly ai: AiSource | null;
  readonly approvedByAccountId: string | null;
}): boolean => row.ai !== null && row.approvedByAccountId === null;

/** Whether two texts are the same words: a difference in white space is no edit. */
export function sameWords(one: string, other: string): boolean {
  const words = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return words(one) === words(other);
}

/** What the list may filter on: a status, or Missing (no translation row yet). */
export type TranslationListStatus = TranslationStatus | 'missing';
export const TRANSLATION_LIST_STATUSES: readonly TranslationListStatus[] = [
  'missing',
  ...TRANSLATION_STATUSES,
];

/**
 * The kinds a buyer's catalogue, and its staff preview, hold. Page texts are served with their page;
 * panel texts are private and must never be named here.
 */
export const CATALOGUE_KINDS: readonly KeyKind[] = ['site', 'email'];

/**
 * The kinds that together are the site in a language: what its publish gate, its coverage and its
 * translator file are about. A read that means "the site" names these; panel texts are not among them.
 */
export const SITE_KINDS: readonly KeyKind[] = ['site', 'email', 'page'];

export type KeyState = 'active' | 'obsolete';

/**
 * What a key translates: `site` and `email` texts come from the code (the release manifest);
 * `page` texts are the published words of a storefront information page (help, about, the legal
 * pages), synced by storefront when the page is published. A release sync never touches a `page`
 * key, and a page sync never touches a code key. `admin` and `seller` texts are those of the two
 * panels (ADR-0068 decision 3), from the release manifest too.
 */
export const KEY_KINDS = ['site', 'email', 'page', 'admin', 'seller'] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

export const isPanelKind = (kind: KeyKind): boolean => kind === 'admin' || kind === 'seller';

/**
 * The key prefixes a page text may use: `page.<page>.` and, for a legal page, `legal.<page>.`;
 * and `showcase.<showcase id>.` for the admin's own title, subtitle and fallback title of one
 * storefront showcase (showcases phase 2, design v5 section 5), which storefront syncs the same way.
 */
export const PAGE_KEY_PREFIX =
  /^(?:(?:page|legal)\.[a-z][a-z0-9-]{0,39}|showcase\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.$/u;
/** One page text key: the page prefix, then a placement id and a short path. */
export const PAGE_KEY =
  /^(?:(?:page|legal)\.[a-z][a-z0-9-]{0,39}|showcase\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/u;
/** The most page prefixes one read of page texts may name (a storefront page's showcases). */
export const MAX_PAGE_PREFIXES_READ = 8;
/** Page keys one "which are Reviewed" read may name: every word of a Market's 500 popups. */
export const MAX_PAGE_KEYS_READ = 3000;
/** The most texts one page may sync, and the longest English of one text. */
export const MAX_PAGE_TEXTS = 2_000;
export const MAX_PAGE_TEXT_LENGTH = 25_000;

/**
 * Keys that belong to a legal page (terms, privacy, cookies policy) are always sensitive: a second
 * person approves every translation of them. The legal pages are still "coming soon"; when they
 * arrive their texts live under this prefix.
 */
export const LEGAL_KEY_PREFIXES: readonly string[] = ['legal.'];

export const isLegalKey = (key: string): boolean =>
  LEGAL_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));

/**
 * Texts of the site about consent, cookies and how reviews are checked (coordinator, 25 Dec 2026): two
 * different people stand behind every translation of them. So they are sensitive, and the approval of an
 * AI draft counts as the first of the two ({@link needsTwoPeople}).
 */
export const TWO_PEOPLE_KEY_PREFIXES: readonly string[] = [
  'consent.',
  'cookies.',
  'review-policy.',
];

export const needsTwoPeople = (key: string): boolean =>
  TWO_PEOPLE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));

/** What the list filters a key by and only code can work out; stored on the key by the syncs. */
export interface KeyFacts {
  readonly area: string;
  /**
   * The English holds a claim word, or the key is a legal page's. Null when the claim check could
   * not run: the list then treats the key as one that holds a claim word.
   */
  readonly claimWord: boolean | null;
}

export function keyFacts(key: string, english: string): KeyFacts {
  let claimWord: boolean | null;
  try {
    claimWord = isLegalKey(key) || hasClaimWord(english);
  } catch {
    claimWord = null;
  }
  return { area: areaOf(key), claimWord };
}

export type SaveProblem =
  | TranslationProblem
  /** The translation carries a claim word the English does not (a new claim). */
  | { readonly code: 'claim.new-claim' }
  /** The claim check could not run: the save is refused (fail closed). */
  | { readonly code: 'claim.check-unavailable' }
  /** An AI draft with other digits, a lost address or an invisible sign. */
  | { readonly code: `draft.${DraftErrorCode}` };

export interface SaveJudgement {
  readonly status: 'draft' | 'reviewed' | 'needs-approval';
  readonly sensitive: boolean;
}

export interface SaveInput {
  /** The language of `text`: the claim check knows its ordinary words (ADR-0068). */
  readonly language: string;
  readonly key: string;
  readonly kind: KeyKind;
  readonly english: string;
  readonly text: string;
  /** The language's CLDR cardinal plural categories. */
  readonly pluralCategories: readonly string[];
  /** Saved as work in progress: it never reaches buyers whatever it holds. */
  readonly asDraft: boolean;
}

/**
 * Whether a text may be saved, and in which status. The ICU and character checks come first, then
 * the claim check (it runs on every translation and fails closed, design 6.1): a claim word the
 * English does not have refuses the save; a claim word that the English has, or a legal key, makes
 * the row sensitive. In a panel (ADR-0068 decision 6) such a new claim word is a warning
 * ({@link hasNewClaim}), not a refusal, and the key decides whether the row is sensitive.
 */
export function judgeSave(input: SaveInput): Result<SaveJudgement, readonly SaveProblem[]> {
  const problems: SaveProblem[] = [...checkTranslation(input.english, input.text, input)];
  let inEnglish: boolean;
  let inText: boolean;
  try {
    inEnglish = hasClaimWord(input.english);
    inText = hasClaimWordIn(input.language, input.text);
  } catch {
    return err([...problems, { code: 'claim.check-unavailable' }]);
  }
  const panel = isPanelKind(input.kind);
  if (!panel && !inEnglish && inText) problems.push({ code: 'claim.new-claim' });
  if (problems.length > 0) return err(problems);
  const sensitive = panel
    ? isSensitivePanelKey(input.key)
    : isLegalKey(input.key) || needsTwoPeople(input.key) || inEnglish || inText;
  return ok({
    status: input.asDraft ? 'draft' : sensitive ? 'needs-approval' : 'reviewed',
    sensitive,
  });
}

/** What becomes of a Reviewed text that may not stay live as it is. */
export interface TakenBack {
  readonly status: 'needs-approval' | 'draft';
  readonly ai: AiSource | null;
}

/**
 * Judges a Reviewed text again with the claim words of the running release (ADR-0068 decision 1); null
 * when it may stay live. A claim that the English does not make takes it back whoever approved it: a
 * save or an approval of it would be refused today. Any other sensitive text needs an approver, and
 * stays when it has one, but an AI text of a key that now needs two people, or that only people
 * translate, does not. A person's text waits for a second person; an AI text is a draft again. Panel texts stay: there a new claim word is a warning
 * ({@link hasNewClaim}). Throws when the claim check cannot run, so nothing counts as judged.
 */
export function judgeReviewed(
  key: { readonly key: string; readonly kind: KeyKind; readonly english: string },
  row: {
    readonly language: string;
    readonly text: string;
    readonly ai: AiSource | null;
    readonly approvedByAccountId: string | null;
  },
): TakenBack | null {
  if (isPanelKind(key.kind)) return null;
  const inEnglish = hasClaimWord(key.english);
  const inText = hasClaimWordIn(row.language, row.text);
  const newClaim = inText && !inEnglish;
  if (row.ai !== null) {
    if (!newClaim && !needsTwoPeople(key.key) && !isHumanOnlyText(key)) return null;
    const doubts = new Set<DraftDoubt>([
      ...row.ai.doubts,
      ...(newClaim ? ['new-claim' as const] : []),
    ]);
    return { status: 'draft', ai: { ...row.ai, doubts: [...doubts] } };
  }
  const sensitive = inEnglish || inText || isLegalKey(key.key) || needsTwoPeople(key.key);
  const stays = !sensitive || (!newClaim && row.approvedByAccountId !== null);
  return stays ? null : { status: 'needs-approval', ai: null };
}

/** Whether the English claims something: a certificate, an allergen, a diet. True when the check cannot run. */
export function englishClaims(english: string): boolean {
  try {
    return hasClaimWord(english);
  } catch {
    return true;
  }
}

/**
 * The warning of a panel text whose translation holds a claim word that its English does not: it is
 * shown to the person who reads the row, and the row is never approved in bulk. True as well when
 * the check cannot run. Always false for the other kinds, where such a text is never saved.
 */
export function hasNewClaim(row: {
  /** The language of `text`, as in {@link SaveInput}. */
  readonly language: string;
  readonly kind: KeyKind;
  readonly english: string;
  readonly text: string | null;
}): boolean {
  if (!isPanelKind(row.kind) || row.text === null) return false;
  try {
    return !hasClaimWord(row.english) && hasClaimWordIn(row.language, row.text);
  } catch {
    return true;
  }
}

/** A key as the catalogue holds it, for planning a sync. */
export interface ExistingKey {
  readonly key: string;
  /** Left out: a code key. */
  readonly kind?: KeyKind;
  readonly fingerprint: string;
  readonly state: KeyState;
}

/** A key as a sync writes it: a manifest key, or a page text. */
export interface SyncKey {
  readonly key: string;
  readonly kind: KeyKind;
  readonly english: string;
  readonly fingerprint: string;
}

export interface KeySyncPlan {
  /** In the manifest, not yet in the catalogue. */
  readonly insert: readonly SyncKey[];
  /** Active in the catalogue with other English: its translations become Changed. */
  readonly changed: readonly SyncKey[];
  /** Obsolete in the catalogue, back in the manifest: translations become Changed (re-check). */
  readonly revived: readonly SyncKey[];
  /** Active in the catalogue, gone from the manifest: translations become Obsolete. */
  readonly obsolete: readonly string[];
}

/**
 * What a sync of `manifest` onto the catalogue changes. Never deletes anything. Page keys are not
 * the release's: they are left as they are, and a code key that has a page key's name is skipped.
 */
export function planKeySync(manifest: Manifest, existing: readonly ExistingKey[]): KeySyncPlan {
  const have = new Map(existing.map((entry) => [entry.key, entry]));
  const inManifest = new Set(manifest.keys.map((entry) => entry.key));
  const insert: ManifestKey[] = [];
  const changed: ManifestKey[] = [];
  const revived: ManifestKey[] = [];
  for (const wanted of manifest.keys) {
    const current = have.get(wanted.key);
    if (current?.kind === 'page') continue;
    if (current === undefined) insert.push(wanted);
    else if (current.state === 'obsolete') revived.push(wanted);
    else if (current.fingerprint !== wanted.fingerprint) changed.push(wanted);
  }
  const obsolete = existing
    .filter(
      (entry) => entry.kind !== 'page' && entry.state === 'active' && !inManifest.has(entry.key),
    )
    .map((entry) => entry.key);
  return { insert, changed, revived, obsolete };
}

export const EMPTY_PLAN: KeySyncPlan = { insert: [], changed: [], revived: [], obsolete: [] };

export const planIsEmpty = (plan: KeySyncPlan): boolean =>
  plan.insert.length + plan.changed.length + plan.revived.length + plan.obsolete.length === 0;

/** One text of a published page: its key (under the page's prefix) and its English. */
export interface PageText {
  readonly key: string;
  readonly english: string;
  readonly fingerprint: string;
}

/**
 * What a sync of one page's texts changes, in the same shape as a release sync: new texts
 * inserted, texts whose English moved Changed, texts back on the page revived, texts gone from the
 * page Obsolete. Only page keys under `prefix` are touched; a code key of the same name is kept.
 */
export function planPageSync(
  prefix: string,
  texts: readonly PageText[],
  existing: readonly ExistingKey[],
): KeySyncPlan {
  const codeKeys = new Set(existing.filter((e) => e.kind !== 'page').map((e) => e.key));
  const ofPage = existing.filter((entry) => entry.kind === 'page' && entry.key.startsWith(prefix));
  const have = new Map(ofPage.map((entry) => [entry.key, entry]));
  const wantedKeys = new Set(texts.map((entry) => entry.key));
  const insert: SyncKey[] = [];
  const changed: SyncKey[] = [];
  const revived: SyncKey[] = [];
  for (const text of texts) {
    const wanted: SyncKey = { ...text, kind: 'page' };
    if (codeKeys.has(text.key)) continue;
    const current = have.get(text.key);
    if (current === undefined) insert.push(wanted);
    else if (current.state === 'obsolete') revived.push(wanted);
    else if (current.fingerprint !== text.fingerprint) changed.push(wanted);
  }
  const obsolete = ofPage
    .filter((entry) => entry.state === 'active' && !wantedKeys.has(entry.key))
    .map((entry) => entry.key);
  return { insert, changed, revived, obsolete };
}
