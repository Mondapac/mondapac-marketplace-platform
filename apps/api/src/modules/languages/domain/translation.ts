import { err, hasClaimWord, hasClaimWordIn, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import {
  areaOf,
  checkTranslation,
  needsHumanReview,
  type Manifest,
  type ManifestKey,
} from '@mondapac/translation-kit';
import type { DraftDoubt, DraftErrorCode, TranslationProblem } from '@mondapac/translation-kit';
import { isSensitivePanelKey } from './panel-sensitive';

// The rules of the translation store (ADR-0057 decisions 8 and 9; language module design 6.1 and
// 6.2). Pure: no I/O. A translator saves a text; if the automatic checks pass it is `reviewed` at
// once and reaches its readers. Only sensitive texts (a claim word; in the panels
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

/**
 * The flag "Needs human review" of a text that is saved now (ADR-0068 decision 5). An AI text has it when the
 * rule of the draft tools or its file asks for it, or the text before it had it. A person's own words never need it; the same words saved
 * again are no edit and keep it. It stops nothing: an approval keeps it, and a person marks it as reviewed.
 */
export function humanReviewOf(
  saved: {
    readonly key: string;
    readonly english: string;
    readonly text: string;
    readonly ai: AiSource | null;
    /** The file of the AI draft asks for it. */
    readonly asked: boolean;
  },
  before: { readonly text: string; readonly needsHumanReview: boolean } | null,
): boolean {
  if (saved.ai !== null) {
    return (
      saved.asked ||
      (before?.needsHumanReview ?? false) ||
      needsHumanReview({ ...saved, doubts: saved.ai.doubts })
    );
  }
  return before !== null && before.needsHumanReview && sameWords(before.text, saved.text);
}

/** What waits for one person: an AI draft that nobody edited or approved. */
export const isAiDraft = (row: {
  readonly status: TranslationListStatus;
  readonly ai: AiSource | null;
}): boolean => row.ai !== null && row.status === 'draft';

/** What stands behind a live text beside its author: a person, or for an AI text the owner's order. */
export interface ApprovalBasis {
  readonly ai: AiSource | null;
  readonly approvedByAccountId: string | null;
  /** The owner's order (`owner-order.ts`); left out, like null: none. */
  readonly approvedByOrder?: string | null;
}

/** Whether the owner's order stands behind the text: only ever a model's, and never beside a person. */
export const isByOwnerOrder = (row: ApprovalBasis): boolean =>
  row.ai !== null && row.approvedByAccountId === null && (row.approvedByOrder ?? null) !== null;

/** Whether somebody stands behind the text beside its author. */
export const isApproved = (row: ApprovalBasis): boolean =>
  row.approvedByAccountId !== null || isByOwnerOrder(row);

/** An AI text that no person approved, also after its English changed. */
export const isUnapprovedAi = (row: ApprovalBasis): boolean =>
  row.ai !== null && row.approvedByAccountId === null;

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
 * `page` texts are the published words of a storefront information page (help, about), synced by storefront when the page is published. A release sync never touches a `page`
 * key, and a page sync never touches a code key. `admin` and `seller` texts are those of the two
 * panels (ADR-0068 decision 3), from the release manifest too.
 */
export const KEY_KINDS = ['site', 'email', 'page', 'admin', 'seller'] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

export const isPanelKind = (kind: KeyKind): boolean => kind === 'admin' || kind === 'seller';

/**
 * The key prefixes a page text may use: `page.<page>.`
 * and `showcase.<showcase id>.` for the admin's own title, subtitle and fallback title of one
 * storefront showcase (showcases phase 2, design v5 section 5), which storefront syncs the same way.
 */
export const PAGE_KEY_PREFIX =
  /^(?:page\.[a-z][a-z0-9-]{0,39}|showcase\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.$/u;
/** One page text key: the page prefix, then a placement id and a short path. */
export const PAGE_KEY =
  /^(?:page\.[a-z][a-z0-9-]{0,39}|showcase\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/u;
/** The most page prefixes one read of page texts may name (a storefront page's showcases). */
export const MAX_PAGE_PREFIXES_READ = 8;
/** Page keys one "which are Reviewed" read may name: every word of a Market's 500 popups. */
export const MAX_PAGE_KEYS_READ = 3000;
/** The most texts one page may sync, and the longest English of one text. */
export const MAX_PAGE_TEXTS = 2_000;
export const MAX_PAGE_TEXT_LENGTH = 25_000;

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
   * The English holds a claim word. Null when the claim check could
   * not run: the list then treats the key as one that holds a claim word.
   */
  readonly claimWord: boolean | null;
}

export function keyFacts(key: string, english: string): KeyFacts {
  let claimWord: boolean | null;
  try {
    claimWord = hasClaimWord(english);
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
  | { readonly code: `draft.${DraftErrorCode}` }
  /** The translation of a mail has a link, an address or a phone number that its English does not. */
  | { readonly code: 'mail.address' }
  /** The translation of a mail speaks of a code, a password or payment details, its English does not. */
  | { readonly code: 'mail.secret' };

/** What the rules of the mails say about a translation; worked out by the application, which knows the mails. */
export interface MailTextFacts {
  /** A second person approves it with a two-step code: a security mail, or a sentence nobody may edit. */
  readonly isProtected: boolean;
  readonly problems: readonly ('mail.address' | 'mail.secret' | 'text.too-long')[];
}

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
  /** For a text of a mail; null for every other kind. */
  readonly mail: MailTextFacts | null;
}

/**
 * Whether a text may be saved, and in which status. The ICU and character checks come first, then
 * the claim check (it runs on every translation and fails closed, design 6.1): a claim word the
 * English does not have refuses the save; a claim word that the English has makes the row
 * sensitive. In a panel (ADR-0068 decision 6) such a new claim word is a warning
 * ({@link hasNewClaim}), not a refusal, and the key decides whether the row is sensitive. A text of a
 * mail is held to the rules of the mails too (email texts plan PR 1.3).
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
  for (const code of input.mail?.problems ?? []) {
    if (!problems.some((found) => found.code === code)) problems.push({ code });
  }
  if (problems.length > 0) return err(problems);
  const sensitive = panel
    ? isSensitivePanelKey(input.key)
    : needsTwoPeople(input.key) || inEnglish || inText || input.mail?.isProtected === true;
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
 * stays when it has one, but an AI text of a key that now needs two people does not, unless the owner
 * ordered it live. A person's text waits for a second person; an AI text is a draft again. Panel texts stay: there a new claim word is a warning
 * ({@link hasNewClaim}). A text that the rules of the mails refuse today is taken back like a new claim.
 * Throws when the claim check cannot run, so nothing counts as judged.
 */
export function judgeReviewed(
  key: { readonly key: string; readonly kind: KeyKind; readonly english: string },
  row: {
    readonly language: string;
    readonly text: string;
  } & ApprovalBasis,
  mail: MailTextFacts | null,
): TakenBack | null {
  if (isPanelKind(key.kind)) return null;
  const inEnglish = hasClaimWord(key.english);
  const inText = hasClaimWordIn(row.language, row.text);
  const newClaim = inText && !inEnglish;
  const refused = newClaim || (mail !== null && mail.problems.length > 0);
  if (row.ai !== null) {
    // The owner ordered every text of the release live, also those that take two people otherwise.
    if (!refused && (!needsTwoPeople(key.key) || isByOwnerOrder(row))) return null;
    const doubts = new Set<DraftDoubt>([
      ...row.ai.doubts,
      ...(newClaim ? ['new-claim' as const] : []),
    ]);
    return { status: 'draft', ai: { ...row.ai, doubts: [...doubts] } };
  }
  const sensitive =
    inEnglish || inText || needsTwoPeople(key.key) || refused || mail?.isProtected === true;
  const stays = !sensitive || (!refused && row.approvedByAccountId !== null);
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
 * shown to the person who reads the row. Approving AI drafts together counts it among the certificate
 * texts; the list's own bulk approval leaves it out. True as well when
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

/** English with its fingerprint. */
export interface EnglishText {
  readonly english: string;
  readonly fingerprint: string;
}

/**
 * Set while an admin's text of a mail is in force: the key's English is the admin's, and `code` is what
 * the code says; null when the code has no such text, as for a paragraph the admin added.
 */
export interface KeyEdit {
  readonly code: EnglishText | null;
}

/** A key as the catalogue holds it, for planning a sync. */
export interface ExistingKey {
  readonly key: string;
  /** Left out: a code key. */
  readonly kind?: KeyKind;
  readonly fingerprint: string;
  readonly state: KeyState;
  readonly edit?: KeyEdit;
}

/** A key as a sync writes it: a manifest key, a page text, or the text of a mail that an admin edited. */
export interface SyncKey extends EnglishText {
  readonly key: string;
  readonly kind: KeyKind;
  /** Left out: the key holds the code's English, so an edit ends. */
  readonly edit?: KeyEdit;
}

export interface KeySyncPlan {
  /** In the manifest, not yet in the catalogue. */
  readonly insert: readonly SyncKey[];
  /** Active in the catalogue with other English: its translations become Changed. */
  readonly changed: readonly SyncKey[];
  /** Obsolete in the catalogue, back in the manifest: translations become Changed (re-check). */
  readonly revived: readonly SyncKey[];
  /** Active in the catalogue, gone from the manifest: translations become Obsolete, and an edit ends. */
  readonly obsolete: readonly string[];
  /** Edited, and the code's own English is another one now: only that is noted, no translation moves. */
  readonly codeMoved: readonly SyncKey[];
}

/**
 * What a sync of `manifest` onto the catalogue changes. Never deletes anything. Page keys are not
 * the release's: they are left as they are, and a code key that has a page key's name is skipped. The
 * text of a mail that an admin put in force stays in force: the release notes its own beside it.
 */
export function planKeySync(manifest: Manifest, existing: readonly ExistingKey[]): KeySyncPlan {
  const have = new Map(existing.map((entry) => [entry.key, entry]));
  const inManifest = new Set(manifest.keys.map((entry) => entry.key));
  const insert: ManifestKey[] = [];
  const changed: ManifestKey[] = [];
  const revived: ManifestKey[] = [];
  const codeMoved: ManifestKey[] = [];
  for (const wanted of manifest.keys) {
    const current = have.get(wanted.key);
    if (current?.kind === 'page') continue;
    if (current === undefined) insert.push(wanted);
    else if (current.state === 'obsolete') revived.push(wanted);
    else if (current.edit !== undefined) {
      if (current.edit.code?.fingerprint !== wanted.fingerprint) codeMoved.push(wanted);
    } else if (current.fingerprint !== wanted.fingerprint) changed.push(wanted);
  }
  const obsolete = existing
    .filter(
      (entry) =>
        entry.kind !== 'page' &&
        entry.state === 'active' &&
        !inManifest.has(entry.key) &&
        // A paragraph that an admin added was never the code's.
        (entry.edit === undefined || entry.edit.code !== null),
    )
    .map((entry) => entry.key);
  return { insert, changed, revived, obsolete, codeMoved };
}

export const EMPTY_PLAN: KeySyncPlan = {
  insert: [],
  changed: [],
  revived: [],
  obsolete: [],
  codeMoved: [],
};

export const planIsEmpty = (plan: KeySyncPlan): boolean =>
  Object.values(plan).every((keys: readonly unknown[]) => keys.length === 0);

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
  return { insert, changed, revived, obsolete, codeMoved: [] };
}

/** A key of a mail as the catalogue holds it. */
export interface MailKey extends EnglishText {
  readonly key: string;
  readonly state: KeyState;
  readonly edit?: KeyEdit;
}

/**
 * What the text of one mail in force changes. `texts` is every part that an admin may write, also the
 * ones left as they were, so that a release does not move their English while the mail is edited; none
 * at all when the code's text is sent. `existing` holds the `email` keys of the mail. Every other key of it
 * goes back to the code's English, or is Obsolete when the code has none.
 */
export function planMailSync(
  texts: readonly (EnglishText & { readonly key: string })[],
  existing: readonly MailKey[],
): KeySyncPlan {
  const have = new Map(existing.map((entry) => [entry.key, entry]));
  const insert: SyncKey[] = [];
  const changed: SyncKey[] = [];
  const revived: SyncKey[] = [];
  for (const { key, english, fingerprint } of texts) {
    const current = have.get(key);
    const wanted = { key, kind: 'email', english, fingerprint } as const;
    // The next release sync fills in what the code says, if it says anything.
    if (current === undefined) insert.push({ ...wanted, edit: { code: null } });
    else if (current.state === 'obsolete') revived.push({ ...wanted, edit: { code: null } });
    else if (current.edit === undefined || current.fingerprint !== fingerprint) {
      const own = { english: current.english, fingerprint: current.fingerprint };
      changed.push({ ...wanted, edit: current.edit ?? { code: own } });
    }
  }
  const inForce = new Set(texts.map(({ key }) => key));
  const obsolete: string[] = [];
  for (const { key, edit } of existing) {
    if (edit === undefined || inForce.has(key)) continue;
    if (edit.code === null) obsolete.push(key);
    else changed.push({ key, kind: 'email', ...edit.code });
  }
  // In the order of a release sync and of an approval of several keys, so that none waits for the other.
  changed.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { insert, changed, revived, obsolete, codeMoved: [] };
}

/** The last revision of a mail's text that its keys follow. */
export interface FollowedMailText {
  readonly revision: number;
  /** False: the text of that revision did not fit the code, so the default was sent. */
  readonly inForce: boolean;
}

/** A mail that was never edited: the code's text is sent. */
export const NEVER_EDITED: FollowedMailText = { revision: 0, inForce: true };

/**
 * Whether the translations of the text that was followed may stand beside the new one: every revision
 * since is a small fix, and both texts are really sent. The same revision that says something else now
 * (a release made it fit, or stop fitting) is no fix.
 */
export const keepsTranslationsSince = (
  followed: FollowedMailText,
  next: FollowedMailText & { readonly sameMeaningSince: number },
): boolean =>
  followed.inForce &&
  next.inForce &&
  next.revision > followed.revision &&
  next.sameMeaningSince <= followed.revision;
