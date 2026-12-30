// The full publish gate of a buyer language (ADR-0057 decision 7; language module design 5.2,
// build phase 10). Pure: no I/O. A language is published only when every required check is done; the
// server asks again at publish time, so a direct API call cannot skip it. The native review is not
// required (owner decision of 30 Dec 2026): who publishes without it says so, and the audit row keeps it.

/**
 * The legal pages of the site. They are shown in English in every language (ADR-0068 decision 7):
 * a lawyer signs once per Market that the English of all of them, and showing them in English only,
 * is right.
 */
export const LEGAL_PAGES = ['terms', 'privacy', 'cookies', 'seller-terms'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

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

export interface GateProgress {
  readonly done: number;
  readonly total: number;
}

/** One fixed list counted for the language (the platform port's shape, kept here so the domain stays pure). */
export interface FixedListCount {
  readonly list: string;
  readonly total: number;
  readonly translated: number;
}

/** The hash of the published content of each legal page; null when none is published. */
export type LegalEnglish = Readonly<Record<LegalPage, string | null>>;
/** The English a lawyer signed, page by page. A page that was not on the list then has no entry. */
export type SignedEnglish = Readonly<Partial<Record<LegalPage, string>>>;

export interface GateInput {
  /** The Market's active site texts, and how many of them are Reviewed in the language. */
  readonly siteText: GateProgress;
  /** The same of the buyer emails. */
  readonly buyerEmails: GateProgress;
  /** Every fixed list the gate must count; a list missing from `fixedLists` fails closed. */
  readonly expectedLists: readonly string[];
  /** Null when an owner of fixed lists is not bound or could not be read. */
  readonly fixedLists: readonly FixedListCount[] | null;
  /** Whether the shared claim-word check reads this language's script and spellings. */
  readonly claimWordsCovered: boolean;
  /** Whether the claim words of the running release judged every stored text (the worker's key sync). */
  readonly claimsJudged: boolean;
  /** Null when the pages could not be read: the check is then not done. */
  readonly legalEnglish: LegalEnglish | null;
  /** What the Market's newest lawyer sign-off names; null when there is none. */
  readonly signedEnglish: SignedEnglish | null;
  /** A native reviewer signed the language off (once, before or after its first publish). */
  readonly nativeReviewSigned: boolean;
}

/** Why a legal page is not done. */
export const LEGAL_PAGE_STATUSES = [
  'signed',
  'english-missing',
  'not-signed',
  'english-changed',
  /** The published page could not be read. */
  'unavailable',
] as const;
export type LegalPageStatus = (typeof LEGAL_PAGE_STATUSES)[number];

export interface GateCheck {
  readonly id: GateCheckId;
  readonly done: boolean;
  /** False: shown, and does not keep the language from being published. */
  readonly required: boolean;
  /** Null for a yes-or-no check (claim words, native review). */
  readonly progress: GateProgress | null;
}

export interface GateAnswer {
  readonly checks: readonly GateCheck[];
  /** The required checks that are not done. */
  readonly checksLeft: number;
  readonly ready: boolean;
  /** Everything is done but the legal pages, which the owner may order to follow later. */
  readonly onlyLegalPagesLeft: boolean;
  /** Per list; null when the fixed lists could not be counted. */
  readonly fixedLists: readonly FixedListCount[] | null;
  readonly legalPages: readonly { readonly page: LegalPage; readonly status: LegalPageStatus }[];
}

/** Done only when there is something to count and all of it is counted. */
const complete = (progress: GateProgress): boolean =>
  progress.total > 0 && progress.done === progress.total;

/** The status of one legal page against the newest sign-off. */
export function legalPageStatus(
  english: string | null | undefined,
  signed: string | undefined,
): LegalPageStatus {
  if (english === undefined) return 'unavailable';
  if (english === null) return 'english-missing';
  if (signed === undefined) return 'not-signed';
  return signed === english ? 'signed' : 'english-changed';
}

/**
 * The six checks of one language (design 5.2). Site text and buyer emails: every active key of the
 * kind Reviewed (a Needs-approval, Draft or Changed text is not). Fixed lists: every list counted
 * and every entry named in the language; a list with no source fails closed. Claim words: the
 * shared claim check covers the language. Legal pages: every page is published in English and the
 * Market's newest lawyer sign-off names that same content of every one of them (a change of one page,
 * its words, links or order, voids the sign-off); pages that cannot be read fail closed; no translation is asked, and the answer is the same for every language.
 * Native review: signed once. It is the only check that is not required.
 */
export function evaluateGate(input: GateInput): GateAnswer {
  const { siteText: site, buyerEmails: emails } = input;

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

  const legalPages = LEGAL_PAGES.map((page) => ({
    page,
    status: legalPageStatus(input.legalEnglish?.[page], input.signedEnglish?.[page]),
  }));
  const legal: GateProgress = {
    done: legalPages.filter((entry) => entry.status === 'signed').length,
    total: LEGAL_PAGES.length,
  };

  const required = [
    { id: 'site-text', done: complete(site), progress: site },
    { id: 'buyer-emails', done: complete(emails), progress: emails },
    { id: 'fixed-lists', done: listsDone, progress: everyListCounted ? lists : null },
    { id: 'claim-words', done: input.claimWordsCovered && input.claimsJudged, progress: null },
    {
      id: 'legal-pages',
      done: legal.done === legal.total,
      progress: input.legalEnglish === null ? null : legal,
    },
  ] as const;
  const checks: GateCheck[] = [
    ...required.map((check) => ({ ...check, required: true })),
    { id: 'native-review', done: input.nativeReviewSigned, required: false, progress: null },
  ];
  const checksLeft = required.filter((check) => !check.done).length;
  return {
    checks,
    checksLeft,
    ready: checksLeft === 0,
    // Pages that could not be read say nothing about the sign-off.
    onlyLegalPagesLeft:
      checksLeft === 1 &&
      legal.done !== legal.total &&
      legalPages.every(({ status }) => status !== 'unavailable'),
    fixedLists: everyListCounted ? input.fixedLists : null,
    legalPages,
  };
}
