import type { TranslationStatus } from './translation';

// The full publish gate of a buyer language (ADR-0057 decision 7; language module design 5.2,
// build phase 10). Pure: no I/O. A language is published only when every check is done; the
// server asks again at publish time, so a direct API call cannot skip it.

/**
 * The legal pages a translated site must carry (owner decision D4): each needs a lawyer's sign-off
 * of its translation, tied to the English it was signed against.
 */
export const LEGAL_PAGES = ['terms', 'privacy', 'cookies'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

export const isLegalPage = (value: unknown): value is LegalPage =>
  typeof value === 'string' && (LEGAL_PAGES as readonly string[]).includes(value);

/** The keys of one legal page: `legal.<page>.*`. */
export const legalPagePrefix = (page: LegalPage): string => `legal.${page}.`;

/** The six checks, in the order the language page lists them. */
export const GATE_CHECKS = [
  'site-text',
  'buyer-emails',
  'fixed-lists',
  'claim-words',
  'legal-pages',
  'native-review',
] as const;
export type GateCheckId = (typeof GATE_CHECKS)[number];

export interface GateKey {
  readonly key: string;
  readonly kind: 'site' | 'email' | 'page';
}

/** One fixed list counted for the language (the platform port's shape, kept here so the domain stays pure). */
export interface FixedListCount {
  readonly list: string;
  readonly total: number;
  readonly translated: number;
}

export interface GateTranslation {
  readonly key: string;
  readonly status: TranslationStatus;
}

/** The newest lawyer sign-off of one legal page of the language. */
export interface GateLegalSignOff {
  readonly page: LegalPage;
  /** The English of the page it was signed against. */
  readonly englishFingerprint: string;
  /** The page's Reviewed translation it was signed against. */
  readonly translationFingerprint: string;
}

export interface GateInput {
  /** The Market's active keys. */
  readonly keys: readonly GateKey[];
  /** The language's translations (any status). */
  readonly translations: readonly GateTranslation[];
  /** Every fixed list the gate must count; a list missing from `fixedLists` fails closed. */
  readonly expectedLists: readonly string[];
  /** Null when an owner of fixed lists is not bound or could not be read. */
  readonly fixedLists: readonly FixedListCount[] | null;
  /** Whether the shared claim-word check reads this language's script and spellings. */
  readonly claimWordsCovered: boolean;
  /** The fingerprint of the current English of each legal page; null when it has no text yet. */
  readonly legalEnglish: Readonly<Record<LegalPage, string | null>>;
  /** The fingerprint of the language's current Reviewed texts of each legal page. */
  readonly legalTranslation: Readonly<Record<LegalPage, string>>;
  readonly legalSignOffs: readonly GateLegalSignOff[];
  /** A native reviewer signed the language off (once, before its first publish). */
  readonly nativeReviewSigned: boolean;
  /** Published once: the native sign-off is not asked again. */
  readonly everPublished: boolean;
}

export interface GateProgress {
  readonly done: number;
  readonly total: number;
}

/** Why a legal page is not done. */
export type LegalPageStatus =
  'signed' | 'english-missing' | 'not-signed' | 'english-changed' | 'translation-changed';

export interface GateCheck {
  readonly id: GateCheckId;
  readonly done: boolean;
  /** Null for a yes-or-no check (claim words, native review). */
  readonly progress: GateProgress | null;
}

export interface GateAnswer {
  readonly checks: readonly GateCheck[];
  readonly checksLeft: number;
  readonly ready: boolean;
  /** Per list; null when the fixed lists could not be counted. */
  readonly fixedLists: readonly FixedListCount[] | null;
  readonly legalPages: readonly { readonly page: LegalPage; readonly status: LegalPageStatus }[];
}

const reviewedOf = (
  keys: readonly GateKey[],
  reviewed: ReadonlySet<string>,
  kind: 'site' | 'email',
): GateProgress => {
  const ofKind = keys.filter((k) => k.kind === kind);
  return { done: ofKind.filter((k) => reviewed.has(k.key)).length, total: ofKind.length };
};

/** Done only when there is something to count and all of it is counted. */
const complete = (progress: GateProgress): boolean =>
  progress.total > 0 && progress.done === progress.total;

/** The status of one legal page against its newest sign-off. */
export function legalPageStatus(
  english: string | null,
  translation: string,
  signOff: GateLegalSignOff | undefined,
): LegalPageStatus {
  if (english === null) return 'english-missing';
  if (signOff === undefined) return 'not-signed';
  if (signOff.englishFingerprint !== english) return 'english-changed';
  return signOff.translationFingerprint === translation ? 'signed' : 'translation-changed';
}

/**
 * The six checks of one language (design 5.2). Site text and buyer emails: every active key of the
 * kind Reviewed (a Needs-approval, Draft or Changed text is not). Fixed lists: every list counted
 * and every entry named in the language; a list with no source fails closed. Claim words: the
 * shared claim check covers the language. Legal pages: each page has English and a sign-off of that
 * same English and of the same Reviewed translation (a later edit of the page's text voids it).
 * Native review: signed once, or the language was published before.
 */
export function evaluateGate(input: GateInput): GateAnswer {
  const reviewed = new Set(
    input.translations.filter((t) => t.status === 'reviewed').map((t) => t.key),
  );
  const site = reviewedOf(input.keys, reviewed, 'site');
  const emails = reviewedOf(input.keys, reviewed, 'email');

  const counted = new Set((input.fixedLists ?? []).map((count) => count.list));
  const everyListCounted =
    input.fixedLists !== null &&
    input.expectedLists.length > 0 &&
    input.expectedLists.every((list) => counted.has(list));
  const lists: GateProgress = (input.fixedLists ?? []).reduce(
    (sum, count) => ({
      done: sum.done + Math.min(count.translated, count.total),
      total: sum.total + count.total,
    }),
    { done: 0, total: 0 },
  );
  const listsDone =
    everyListCounted && (input.fixedLists ?? []).every((count) => count.translated >= count.total);

  const newest = new Map(input.legalSignOffs.map((signOff) => [signOff.page, signOff]));
  const legalPages = LEGAL_PAGES.map((page) => ({
    page,
    status: legalPageStatus(
      input.legalEnglish[page],
      input.legalTranslation[page],
      newest.get(page),
    ),
  }));
  const legal: GateProgress = {
    done: legalPages.filter((entry) => entry.status === 'signed').length,
    total: LEGAL_PAGES.length,
  };
  const native = input.nativeReviewSigned || input.everPublished;

  const checks: GateCheck[] = [
    { id: 'site-text', done: complete(site), progress: site },
    { id: 'buyer-emails', done: complete(emails), progress: emails },
    { id: 'fixed-lists', done: listsDone, progress: everyListCounted ? lists : null },
    { id: 'claim-words', done: input.claimWordsCovered, progress: null },
    { id: 'legal-pages', done: legal.done === legal.total, progress: legal },
    { id: 'native-review', done: native, progress: null },
  ];
  const checksLeft = checks.filter((check) => !check.done).length;
  return {
    checks,
    checksLeft,
    ready: checksLeft === 0,
    fixedLists: everyListCounted ? input.fixedLists : null,
    legalPages,
  };
}
