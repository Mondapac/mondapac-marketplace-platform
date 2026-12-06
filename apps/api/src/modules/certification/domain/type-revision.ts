import { err, ok, type Result } from '@mondapac/shared-kernel';
import { collapseRuns, compactForm, normaliseClaimText, tokenise } from './claim-text-matcher';
import type { CertificationTypeCode } from './claim-types';
import { CLAIM_TERM_STOP_LIST, FORBIDDEN_TYPE_TEXT_WORDS } from './type-wording-data';

export const VERIFICATION_MODES = ['THIRD_PARTY_DOCUMENT', 'SELF_DECLARATION'] as const;
export type VerificationMode = (typeof VERIFICATION_MODES)[number];

/** A type's default is never `SELLER_OR_MANUFACTURER` (brief s5, AC 4). */
export type TypeDefaultBasis = 'SELLER_REQUIRED' | 'NOT_APPLICABLE';

export interface TypeLocaleContent {
  readonly name: string;
  readonly customerDescription: string;
  /** Written by people (R10); each a phrase of one or more tokens. */
  readonly claimTerms: readonly string[];
}

/** The content of one type revision (design 2.1). A revision is never edited. */
export interface TypeRevisionContent {
  readonly verificationMode: VerificationMode;
  readonly requiresIssuerRegistry: boolean;
  readonly requiresDocument: boolean;
  readonly requiresExpiry: boolean;
  readonly defaultBasis: TypeDefaultBasis;
  readonly autoApproveSelfDeclaration: boolean;
  /** A key of the design system's icon set (ADR-0017); never an uploaded file. */
  readonly badgeIconKey: string;
  readonly locales: Readonly<Record<string, TypeLocaleContent>>;
}

export type TypeRevisionProblem =
  | { readonly code: 'type.code-invalid' }
  | { readonly code: 'type.verification-mode-invalid' }
  | { readonly code: 'type.default-basis-invalid' }
  | { readonly code: 'type.auto-approve-needs-self-declaration' }
  | { readonly code: 'type.locale-not-supported'; readonly locale: string }
  | { readonly code: 'type.locale-missing'; readonly locale: string }
  | { readonly code: 'type.text-invalid'; readonly locale: string }
  | { readonly code: 'type.claim-term-unmatchable'; readonly locale: string }
  | { readonly code: 'type.claim-terms-missing' }
  | { readonly code: 'type.badge-icon-invalid' }
  | { readonly code: 'type.verification-mode-immutable' }
  | { readonly code: 'type.document-required' }
  | { readonly code: 'type.issuer-registry-not-allowed' }
  | { readonly code: 'type.text-forbidden-word'; readonly locale: string }
  | { readonly code: 'type.claim-term-too-common'; readonly locale: string };

const CODE_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
export const BADGE_ICON_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
export const MAX_TYPE_NAME_LENGTH = 80;
export const MAX_TYPE_DESCRIPTION_LENGTH = 500;
export const MAX_TERMS_PER_LOCALE = 200;
export const MAX_TERM_LENGTH = 100;
const MAX_NAME = MAX_TYPE_NAME_LENGTH;
const MAX_DESCRIPTION = MAX_TYPE_DESCRIPTION_LENGTH;

/** Each list entry as its token sequence after the matcher's normalisation and leet map. */
function wordForms(text: string): string[] {
  return tokenise(normaliseClaimText(text)).map((token) => compactForm(token));
}

const FORBIDDEN_FORMS: readonly (readonly string[])[] = FORBIDDEN_TYPE_TEXT_WORDS.map(wordForms);
/** Each phrase with its separators removed and its runs folded: `guarantee` is `guarante`. */
const FORBIDDEN_COMPACT: readonly string[] = FORBIDDEN_FORMS.map((words) =>
  collapseRuns(words.join('')),
).filter((form) => form.length > 0);
const STOP_FORMS: ReadonlySet<string> = new Set(
  CLAIM_TERM_STOP_LIST.flatMap((word) => wordForms(word)),
);

/**
 * True when a run of whole words of the text, joined and with its runs folded, is a forbidden
 * phrase compacted the same way: `guaran-tee`, `g.u.a.r.a.n.t.e.e` and `guaaaranteed` are caught,
 * and the match never starts or ends inside a word, so `secure` never matches `cure`.
 */
function hasCompactedForbiddenRun(tokens: readonly string[]): boolean {
  for (let start = 0; start < tokens.length; start++) {
    let joined = '';
    for (let end = start; end < tokens.length; end++) {
      joined += tokens[end];
      const folded = collapseRuns(joined);
      if (FORBIDDEN_COMPACT.includes(folded)) return true;
      if (FORBIDDEN_COMPACT.every((form) => folded.length > form.length)) break;
    }
  }
  return false;
}

/**
 * True when the text holds a forbidden word or phrase (design 5): as whole words, or as a run of
 * whole words that reads as one once separators are removed and stretched letters folded.
 */
export function hasForbiddenTypeWord(text: string): boolean {
  let tokens: string[];
  try {
    tokens = wordForms(text);
  } catch {
    return true; // fails closed: a text the matcher cannot read is refused
  }
  return (
    FORBIDDEN_FORMS.some(
      (phrase) =>
        phrase.length > 0 &&
        tokens.some((_, start) => phrase.every((word, i) => tokens[start + i] === word)),
    ) || hasCompactedForbiddenRun(tokens)
  );
}

/**
 * True when every word of the term is a common word of the stop-list (design 5): `fresh` and
 * `fresh food` are refused, `certified organic` is not.
 */
export function isTooCommonClaimTerm(term: string): boolean {
  try {
    const words = wordForms(term);
    return words.length > 0 && words.every((word) => STOP_FORMS.has(word));
  } catch {
    return false; // an unreadable term is `type.claim-term-unmatchable` already
  }
}
/**
 * A term shorter than this after the matcher's own compaction would match almost any text in
 * the second pass (Hassan M1). A per-script exception needs the product owner's word.
 */
export const MIN_CLAIM_TERM_COMPACT_LENGTH = 3;

/** True when the matcher can use the term and it is not so short that it matches everything. */
function termMatchable(term: string): boolean {
  try {
    const normalised = normaliseClaimText(term);
    const tokens = tokenise(normalised);
    // The minimum applies to the plain letters too: leet punctuation ("a!!") must not pad it.
    return (
      tokens.length > 0 &&
      [...tokens.join('')].length >= MIN_CLAIM_TERM_COMPACT_LENGTH &&
      [...compactForm(normalised)].length >= MIN_CLAIM_TERM_COMPACT_LENGTH
    );
  } catch {
    return false;
  }
}

export function isCertificationTypeCode(value: unknown): value is CertificationTypeCode {
  return typeof value === 'string' && CODE_PATTERN.test(value);
}

// Plain text: no markup, control or invisible characters (brief s5). The zero-width non-joiner
// and joiner stay allowed: Persian, Arabic and Indic scripts need them to spell words.
const hasMarkupOrControl = (s: string): boolean =>
  /[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}\u3164\uffa0\u2800]|\p{M}{4}/u.test(
    s,
  );
const textOk = (s: unknown, max: number): boolean =>
  typeof s === 'string' &&
  s.length <= max &&
  /[\p{L}\p{N}]/u.test(s) &&
  !hasMarkupOrControl(s.replace(/[\u200c\u200d]/gu, ''));

/** One refused part of a candidate term list: a path under `termsByLocale` and a code. */
export interface CandidateTermsProblem {
  readonly path: string;
  readonly code:
    'type' | 'locale-not-supported' | 'too-many' | 'text-invalid' | 'unmatchable' | 'empty';
}

/**
 * Validates a CANDIDATE claim term list (per locale) the way {@link validateTypeRevision} checks
 * the terms of a revision: the same text rule, length and count limits, and the same
 * matchability test. A term the matcher cannot use is refused, never dropped. Locales must be
 * supported by the Market; a supported locale may be absent. At least one term overall (catalog
 * design 6.5, request X-1). Returns the terms per locale, copied.
 */
export function validateCandidateClaimTerms(
  termsByLocale: unknown,
  supportedLocales: readonly string[],
): Result<Readonly<Record<string, readonly string[]>>, readonly CandidateTermsProblem[]> {
  if (typeof termsByLocale !== 'object' || termsByLocale === null || Array.isArray(termsByLocale)) {
    return err([{ path: 'termsByLocale', code: 'type' }]);
  }
  const problems: CandidateTermsProblem[] = [];
  const out: Record<string, readonly string[]> = {};
  let total = 0;
  for (const locale of Object.keys(termsByLocale)) {
    const path = `termsByLocale.${locale.slice(0, 16)}`;
    if (!supportedLocales.includes(locale)) {
      problems.push({ path, code: 'locale-not-supported' });
      continue;
    }
    const terms: unknown = (termsByLocale as Record<string, unknown>)[locale];
    if (!Array.isArray(terms) || Object.keys(terms).length !== terms.length) {
      problems.push({ path, code: 'type' });
      continue;
    }
    if (terms.length > MAX_TERMS_PER_LOCALE) {
      problems.push({ path, code: 'too-many' });
      continue;
    }
    if (!terms.every((t) => textOk(t, MAX_TERM_LENGTH))) {
      problems.push({ path, code: 'text-invalid' });
      continue;
    }
    if (!(terms as string[]).every(termMatchable)) {
      problems.push({ path, code: 'unmatchable' });
      continue;
    }
    out[locale] = [...(terms as string[])];
    total += terms.length;
  }
  if (problems.length === 0 && total === 0) {
    problems.push({ path: 'termsByLocale', code: 'empty' });
  }
  return problems.length > 0 ? err(problems) : ok(out);
}

/**
 * Validates a revision against the Market's `supportedLocales` (the languages every revision must
 * be written in: the default and the Published ones) and `allowedLocales` (the languages it may
 * also carry: Draft ones too, default `supportedLocales`) and, when there is a previous
 * published revision, the immutability of `verificationMode` (H1). Every supported locale
 * needs a name and a description; claim terms may be empty for a locale. The badge names one of
 * `badgeArtworkKeys`, the checked-in artwork list (configuration, FE-091): only artwork that
 * exists can be chosen.
 */
export function validateTypeRevision(
  content: TypeRevisionContent,
  supportedLocales: readonly string[],
  previous: TypeRevisionContent | null,
  badgeArtworkKeys: readonly string[],
  allowedLocales: readonly string[] = supportedLocales,
): Result<TypeRevisionContent, readonly TypeRevisionProblem[]> {
  const problems: TypeRevisionProblem[] = [];
  if (!(VERIFICATION_MODES as readonly string[]).includes(content.verificationMode)) {
    problems.push({ code: 'type.verification-mode-invalid' });
  } else if (previous !== null && previous.verificationMode !== content.verificationMode) {
    problems.push({ code: 'type.verification-mode-immutable' });
  }
  if (content.defaultBasis !== 'SELLER_REQUIRED' && content.defaultBasis !== 'NOT_APPLICABLE') {
    problems.push({ code: 'type.default-basis-invalid' });
  }
  if (content.autoApproveSelfDeclaration && content.verificationMode !== 'SELF_DECLARATION') {
    problems.push({ code: 'type.auto-approve-needs-self-declaration' });
  }
  // A certificate from an issuer is a document a person reviews; a seller's own declaration has
  // no issuer (new-type design 5).
  if (content.verificationMode === 'THIRD_PARTY_DOCUMENT' && !content.requiresDocument) {
    problems.push({ code: 'type.document-required' });
  }
  if (content.verificationMode === 'SELF_DECLARATION' && content.requiresIssuerRegistry) {
    problems.push({ code: 'type.issuer-registry-not-allowed' });
  }
  if (
    !BADGE_ICON_KEY_PATTERN.test(content.badgeIconKey) ||
    !badgeArtworkKeys.includes(content.badgeIconKey)
  ) {
    problems.push({ code: 'type.badge-icon-invalid' });
  }
  for (const locale of Object.keys(content.locales)) {
    if (!allowedLocales.includes(locale) && !supportedLocales.includes(locale)) {
      problems.push({ code: 'type.locale-not-supported', locale });
    }
  }
  for (const locale of supportedLocales) {
    const l = Object.hasOwn(content.locales, locale) ? content.locales[locale] : undefined;
    if (l === undefined || l === null || typeof l !== 'object') {
      problems.push({ code: 'type.locale-missing', locale });
      continue;
    }
    const termsOk =
      Array.isArray(l.claimTerms) &&
      Object.keys(l.claimTerms).length === l.claimTerms.length && // no holes
      l.claimTerms.length <= MAX_TERMS_PER_LOCALE &&
      l.claimTerms.every((t) => textOk(t, MAX_TERM_LENGTH));
    if (!textOk(l.name, MAX_NAME) || !textOk(l.customerDescription, MAX_DESCRIPTION) || !termsOk) {
      problems.push({ code: 'type.text-invalid', locale });
    } else if (!l.claimTerms.every(termMatchable)) {
      problems.push({ code: 'type.claim-term-unmatchable', locale });
    } else {
      if (hasForbiddenTypeWord(l.name) || hasForbiddenTypeWord(l.customerDescription)) {
        problems.push({ code: 'type.text-forbidden-word', locale });
      }
      if (l.claimTerms.some(isTooCommonClaimTerm)) {
        problems.push({ code: 'type.claim-term-too-common', locale });
      }
    }
  }
  // Every type has a human-written term list in at least one locale, active or not: without
  // one its words would pass the claim-text control unseen (Hassan).
  const anyTerm = Object.keys(content.locales).some((locale) => {
    const l = Object.hasOwn(content.locales, locale) ? content.locales[locale] : undefined;
    return Array.isArray(l?.claimTerms) && l.claimTerms.length > 0;
  });
  if (!anyTerm) problems.push({ code: 'type.claim-terms-missing' });
  return problems.length > 0 ? err(problems) : ok(content);
}

export type TypeRelaxation =
  | 'auto-approve-enabled'
  | 'document-no-longer-required'
  | 'issuer-registry-no-longer-required'
  | 'expiry-no-longer-required'
  | 'default-basis-relaxed'
  | 'claim-term-removed'
  | 'locale-dropped';

export interface TypeRevisionClassification {
  readonly relaxations: readonly TypeRelaxation[];
  /** True when the vocabulary changed in either direction, so catalog re-scans (design 3.6). */
  readonly claimTermsChanged: boolean;
}

const termKey = (t: string): string => normaliseClaimText(t);

/**
 * Compares a new revision with the published one. A revision that relaxes a setting, removes a
 * claim term in any locale or drops a locale waits for a second admin (design 3.6; Hassan C2).
 * Terms compare after normalisation, so a case-only edit is no removal.
 */
export function classifyTypeRevision(
  previous: TypeRevisionContent | null,
  next: TypeRevisionContent,
): TypeRevisionClassification {
  if (previous === null) return { relaxations: [], claimTermsChanged: true };
  const relaxations: TypeRelaxation[] = [];
  if (!previous.autoApproveSelfDeclaration && next.autoApproveSelfDeclaration) {
    relaxations.push('auto-approve-enabled');
  }
  if (previous.requiresDocument && !next.requiresDocument) {
    relaxations.push('document-no-longer-required');
  }
  if (previous.requiresIssuerRegistry && !next.requiresIssuerRegistry) {
    relaxations.push('issuer-registry-no-longer-required');
  }
  if (previous.requiresExpiry && !next.requiresExpiry)
    relaxations.push('expiry-no-longer-required');
  if (previous.defaultBasis === 'NOT_APPLICABLE' && next.defaultBasis === 'SELLER_REQUIRED') {
    relaxations.push('default-basis-relaxed');
  }
  let changed = false;
  let removed = false;
  let dropped = false;
  for (const locale of Object.keys(previous.locales)) {
    const before = new Set(previous.locales[locale]!.claimTerms.map(termKey));
    const nextLocale = Object.hasOwn(next.locales, locale) ? next.locales[locale] : undefined;
    const after = new Set((nextLocale?.claimTerms ?? []).map(termKey));
    if (nextLocale === undefined) {
      dropped = true;
      if (before.size > 0) changed = true;
      continue;
    }
    for (const t of before) if (!after.has(t)) removed = true;
    for (const t of after) if (!before.has(t)) changed = true;
    if (removed) changed = true;
  }
  for (const locale of Object.keys(next.locales)) {
    if (!Object.hasOwn(previous.locales, locale) && next.locales[locale]!.claimTerms.length > 0) {
      changed = true;
    }
  }
  if (removed) relaxations.push('claim-term-removed');
  if (dropped) relaxations.push('locale-dropped');
  return { relaxations, claimTermsChanged: changed };
}

/** One line of the diff a second admin reads before approving (design 7.6). */
export interface TypeRevisionDiffEntry {
  /** A setting key, `locales.<locale>`, `names.<locale>`, `descriptions.<locale>`, `terms.<locale>`. */
  readonly path: string;
  readonly before: string | boolean | null;
  readonly after: string | boolean | null;
  /** Why the second admin is needed (the rule of {@link classifyTypeRevision}). */
  readonly relaxes: boolean;
}

const SETTING_KEYS = [
  'requiresIssuerRegistry',
  'requiresDocument',
  'requiresExpiry',
  'defaultBasis',
  'autoApproveSelfDeclaration',
  'badgeIconKey',
] as const;

function settingRelaxes(
  key: (typeof SETTING_KEYS)[number],
  before: TypeRevisionContent,
  after: TypeRevisionContent,
): boolean {
  switch (key) {
    case 'autoApproveSelfDeclaration':
      return !before.autoApproveSelfDeclaration && after.autoApproveSelfDeclaration;
    case 'requiresDocument':
    case 'requiresIssuerRegistry':
    case 'requiresExpiry':
      return before[key] && !after[key];
    case 'defaultBasis':
      return before.defaultBasis === 'NOT_APPLICABLE' && after.defaultBasis === 'SELLER_REQUIRED';
    case 'badgeIconKey':
      return false;
  }
}

/**
 * The differences between the published revision and a proposed one, computed from the two
 * revisions (data design 3.20: the diff is never stored). Settings first, then dropped and added
 * locales, then per locale its name, description and terms (removed, then added). Terms compare
 * after the matcher's normalisation, as {@link classifyTypeRevision} does; `relaxes` is that same
 * rule per line. `verificationMode` never differs (H1).
 */
export function typeRevisionDiff(
  before: TypeRevisionContent,
  after: TypeRevisionContent,
): readonly TypeRevisionDiffEntry[] {
  const entries: TypeRevisionDiffEntry[] = [];
  for (const key of SETTING_KEYS) {
    if (before[key] !== after[key]) {
      entries.push({
        path: key,
        before: before[key],
        after: after[key],
        relaxes: settingRelaxes(key, before, after),
      });
    }
  }
  const beforeLocales = Object.keys(before.locales).sort();
  const afterLocales = Object.keys(after.locales).sort();
  for (const locale of beforeLocales) {
    if (!Object.hasOwn(after.locales, locale)) {
      entries.push({ path: `locales.${locale}`, before: true, after: false, relaxes: true });
    }
  }
  for (const locale of afterLocales) {
    if (!Object.hasOwn(before.locales, locale)) {
      entries.push({ path: `locales.${locale}`, before: false, after: true, relaxes: false });
    }
  }
  for (const locale of afterLocales) {
    const next = after.locales[locale]!;
    const previous = Object.hasOwn(before.locales, locale) ? before.locales[locale]! : null;
    if (previous?.name !== next.name) {
      entries.push({
        path: `names.${locale}`,
        before: previous?.name ?? null,
        after: next.name,
        relaxes: false,
      });
    }
    if (previous?.customerDescription !== next.customerDescription) {
      entries.push({
        path: `descriptions.${locale}`,
        before: previous?.customerDescription ?? null,
        after: next.customerDescription,
        relaxes: false,
      });
    }
    const beforeKeys = new Set((previous?.claimTerms ?? []).map(termKey));
    const afterKeys = new Set(next.claimTerms.map(termKey));
    for (const term of previous?.claimTerms ?? []) {
      if (!afterKeys.has(termKey(term))) {
        entries.push({ path: `terms.${locale}`, before: term, after: null, relaxes: true });
      }
    }
    for (const term of next.claimTerms) {
      if (!beforeKeys.has(termKey(term))) {
        entries.push({ path: `terms.${locale}`, before: null, after: term, relaxes: false });
      }
    }
  }
  return entries;
}

export type Publication = 'publish-now' | 'pending-second-admin';

export const publicationOf = (c: TypeRevisionClassification): Publication =>
  c.relaxations.length > 0 ? 'pending-second-admin' : 'publish-now';

export type SecondAdminProblem = { readonly code: 'approval.same-admin' };

/** The approver of a relaxation, a reactivation or a policy relaxation is not its author (H1, Q3). */
export function assertSecondAdmin(
  authorAccountId: string,
  approverAccountId: string,
): Result<true, SecondAdminProblem> {
  const a = authorAccountId.trim().toLowerCase();
  const b = approverAccountId.trim().toLowerCase();
  if (a === '' || b === '') return err({ code: 'approval.same-admin' });
  return a === b ? err({ code: 'approval.same-admin' }) : ok(true);
}
