import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result, Temporal } from '@mondapac/shared-kernel';

// The brand entity (catalog brand package). A brand is shared by every Market: it carries no
// `market_id` (see the schema comment on CatalogBrand), so nothing here depends on a Market.
//
//   draft ---approve---> active ---archive---> archived
//     |                                           ^
//     +-------------------archive-----------------+      (a merge archives its source too)
//
// Undo of a merge (within 30 days, brands upgrade PR 2.1) takes a merged source back to the
// status it had before the merge. Restore (PR 2.3) brings back a brand that was archived without a
// merge: to `active`, or to `draft` for a seller's proposal that was never approved.
//
// A seller's proposal is born `draft` and invisible until an admin approves it; an admin creates
// an `active` brand straight away. An archived brand keeps its row and its slug, so a link to it
// never points at another brand. Its other spellings are free for other brands: a merge gives them
// to the target, any other archive sets them aside (`brand_archived_aliases`) for a Restore.

export const BRAND_STATUSES = ['draft', 'active', 'archived'] as const;
export type BrandStatus = (typeof BRAND_STATUSES)[number];

export const BRAND_NAME_MAX = 120;
export const BRAND_SLUG_MAX = 80;
/** A generated slug leaves room for a numeric suffix (`-2`, `-10`, ...). */
export const BRAND_SLUG_BASE_MAX = 70;
export const BRAND_SUMMARY_MAX = 1000;
export const BRAND_LOGO_ALT_MAX = 200;
/** The search title and description, as long as a category's (the Google preview's limits). */
export const BRAND_SEO_TITLE_MAX = 60;
export const BRAND_SEO_DESCRIPTION_MAX = 160;
/** The focus point of a header picture nobody set: the centre, in percent. */
export const BRAND_FOCUS_CENTRE = 50;
/** The longest archive reason, in characters (code points; the database counts the same way). */
export const BRAND_ARCHIVE_REASON_MAX = 500;
/** How many proposals of one seller may wait for a decision at once. */
export const MAX_OPEN_PROPOSALS_PER_SELLER = 5;
/** The most other spellings an admin may give a brand (a merge may leave more; none is removed). */
export const MAX_BRAND_ALIASES = 20;

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;
/** Control, format and separator characters other than a plain space: never part of a name. */
const HIDDEN_OR_CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;
/** A letter of another script than Latin: the search texts are English (as a category's). */
const NON_ENGLISH = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
/** The zero-width joiners Persian, Arabic and Indic words are written with: part of a text. */
const JOINERS = /[\u200C\u200D]/gu;
/**
 * Control characters, lone surrogates and line or paragraph separators: never part of an archive
 * reason. Format characters stay allowed (a Persian or Arabic note needs the zero-width non-joiner).
 */
const REASON_FORBIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Why a typed archive reason was refused, as the problem code of its field. */
export type BrandArchiveReasonProblem = 'type' | 'too-long' | 'chars';

/**
 * An admin's optional archive reason as it is stored: trimmed, at most
 * {@link BRAND_ARCHIVE_REASON_MAX} characters, no control character. Absent, null or empty after
 * trimming is no reason (null). The text is shown to the proposing seller later; it is never an
 * input to a decision.
 */
export function brandArchiveReasonOf(
  raw: unknown,
): Result<string | null, BrandArchiveReasonProblem> {
  if (raw === undefined || raw === null) return ok(null);
  if (typeof raw !== 'string') return err('type');
  const reason = raw.trim();
  if (reason === '') return ok(null);
  if ([...reason].length > BRAND_ARCHIVE_REASON_MAX) return err('too-long');
  if (REASON_FORBIDDEN.test(reason)) return err('chars');
  return ok(reason);
}

/**
 * A name as it is stored: inner runs of whitespace become one space, the ends are trimmed. The
 * result is what the database CHECK `name = btrim(name)` expects. Not validated here.
 */
export function tidyBrandName(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

/**
 * The near-duplicate key of a name: trimmed, lower case, "&" read as "and", letters and digits
 * only. "Fuji & Co.", "FUJI AND CO" and "fuji-and-co" share one key. The migration computes the
 * same key in SQL (`pg_temp.brand_name_key`); the two agree on ASCII letters and digits, which is
 * what the migration test checks.
 */
export function brandNameKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The slug a name suggests: lower case ASCII words joined by hyphens, accents removed, at most
 * {@link BRAND_SLUG_BASE_MAX} characters; `brand` when nothing is left. The migration derives its
 * slugs the same way, minus the accent step (SQL has no `unaccent` here), so an accented name can
 * get a different slug in the backfill; the slug is stored, never recomputed.
 */
export function suggestBrandSlug(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, BRAND_SLUG_BASE_MAX)
    .replace(/-+$/gu, '');
  return words === '' ? 'brand' : words;
}

export const isBrandSlug = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= BRAND_SLUG_MAX && SLUG_PATTERN.test(value);

/** Whether two spellings are the same brand name apart from case and edge spaces. */
export const sameBrandSpelling = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** One refused field: its path and a stable code. */
export interface BrandFieldProblem {
  readonly path: string;
  readonly code: string;
}

/** The editable content of a brand, validated. */
export interface BrandContent {
  readonly name: string;
  readonly summary: string | null;
  readonly originCountry: string | null;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  readonly headerImageId: string | null;
}

/**
 * What search engines are told about the brand page, in English for every Market (the site has one
 * address per page, whatever the language); null is the automatic text.
 */
export interface BrandSeo {
  readonly title: string | null;
  readonly description: string | null;
  /** True: the page asks search engines not to list it. */
  readonly noindex: boolean;
}

/** The point of the header picture every crop keeps in view, in percent from its top left. */
export interface BrandFocus {
  readonly x: number;
  readonly y: number;
}

/** One translation of the short description as an editor sends it (brands upgrade PR 3.1). */
export interface BrandTextInput {
  readonly locale: string;
  /** Null removes the translation. */
  readonly summary: string | null;
  /** The source text it was made from; null: the source text of the same save. */
  readonly sourceFingerprint: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function optionalText(
  value: unknown,
  path: string,
  max: number,
  problems: BrandFieldProblem[],
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    problems.push({ path, code: 'type' });
    return null;
  }
  const tidy = tidyBrandName(value);
  if (tidy.replace(JOINERS, '') === '') return null;
  if (tidy.length > max) problems.push({ path, code: 'too-long' });
  else if (HIDDEN_OR_CONTROL.test(tidy.replace(JOINERS, ''))) {
    problems.push({ path, code: 'chars' });
  }
  return tidy;
}

function optionalImageId(
  value: unknown,
  path: string,
  problems: BrandFieldProblem[],
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !UUID.test(value)) {
    problems.push({ path, code: 'format' });
    return null;
  }
  return value;
}

/**
 * Validates the content fields of a create or an edit. Every field is judged; the problems come
 * back together so a form shows them at once. A logo needs its alt text and alt text needs a logo.
 */
export function parseBrandContent(
  input: {
    readonly name?: unknown;
    readonly summary?: unknown;
    readonly originCountry?: unknown;
    readonly logoImageId?: unknown;
    readonly logoAlt?: unknown;
    readonly headerImageId?: unknown;
  },
  isBlocked: (text: string) => boolean = () => false,
): Result<BrandContent, readonly BrandFieldProblem[]> {
  const problems: BrandFieldProblem[] = [];
  let name = '';
  if (typeof input.name !== 'string') problems.push({ path: 'name', code: 'required' });
  else {
    name = tidyBrandName(input.name);
    if (name === '') problems.push({ path: 'name', code: 'required' });
    else if (name.length > BRAND_NAME_MAX) problems.push({ path: 'name', code: 'too-long' });
    else if (HIDDEN_OR_CONTROL.test(name)) problems.push({ path: 'name', code: 'chars' });
    else if (brandNameKey(name) === '') problems.push({ path: 'name', code: 'no-letters' });
  }
  const summary = optionalText(input.summary, 'summary', BRAND_SUMMARY_MAX, problems);
  let originCountry: string | null = null;
  if (input.originCountry !== undefined && input.originCountry !== null) {
    if (typeof input.originCountry !== 'string' || !COUNTRY_PATTERN.test(input.originCountry)) {
      problems.push({ path: 'originCountry', code: 'format' });
    } else originCountry = input.originCountry;
  }
  const logoImageId = optionalImageId(input.logoImageId, 'logoImageId', problems);
  const logoAlt = optionalText(input.logoAlt, 'logoAlt', BRAND_LOGO_ALT_MAX, problems);
  const headerImageId = optionalImageId(input.headerImageId, 'headerImageId', problems);
  if (logoImageId !== null && logoAlt === null)
    problems.push({ path: 'logoAlt', code: 'required' });
  if (logoImageId === null && logoAlt !== null) problems.push({ path: 'logoAlt', code: 'no-logo' });
  // The Market's content filter: the summary and the logo's alt text are public, and the alt text
  // is read aloud. A field already refused for another reason is not judged twice.
  for (const [path, text] of [
    ['name', name],
    ['summary', summary],
    ['logoAlt', logoAlt],
  ] as const) {
    if (text !== null && isBlocked(text) && !problems.some((problem) => problem.path === path)) {
      problems.push({ path, code: 'blocked-term' });
    }
  }
  if (problems.length > 0) return err(problems);
  return ok({ name, summary, originCountry, logoImageId, logoAlt, headerImageId });
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function unknownKeys(
  record: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  path: string,
  problems: BrandFieldProblem[],
): void {
  for (const key of Object.keys(record).sort()) {
    if (!allowed.includes(key))
      problems.push({ path: `${path}.${key.slice(0, 32)}`, code: 'unknown' });
  }
}

/**
 * The search texts of a page save: `{ title, description, noindex }`, the whole object (a text left
 * out or empty is the automatic one; `noindex` must be said).
 */
export function parseBrandSeo(
  raw: unknown,
  isBlocked: (text: string) => boolean = () => false,
): Result<BrandSeo, readonly BrandFieldProblem[]> {
  if (!isRecord(raw)) return err([{ path: 'seo', code: 'type' }]);
  const problems: BrandFieldProblem[] = [];
  unknownKeys(raw, ['title', 'description', 'noindex'], 'seo', problems);
  const title = optionalText(raw['title'], 'seo.title', BRAND_SEO_TITLE_MAX, problems);
  const description = optionalText(
    raw['description'],
    'seo.description',
    BRAND_SEO_DESCRIPTION_MAX,
    problems,
  );
  const noindex = raw['noindex'];
  if (typeof noindex !== 'boolean') {
    problems.push({ path: 'seo.noindex', code: noindex === undefined ? 'required' : 'type' });
  }
  for (const [path, text] of [
    ['seo.title', title],
    ['seo.description', description],
  ] as const) {
    if (text === null || problems.some((problem) => problem.path === path)) continue;
    if (NON_ENGLISH.test(text)) problems.push({ path, code: 'english-only' });
    else if (isBlocked(text)) problems.push({ path, code: 'blocked-term' });
  }
  if (problems.length > 0) return err(problems);
  return ok({ title, description, noindex: noindex === true });
}

/** The focus point of a page save: `{ x, y }`, whole percents from 0 to 100. */
export function parseBrandFocus(raw: unknown): Result<BrandFocus, readonly BrandFieldProblem[]> {
  if (!isRecord(raw)) return err([{ path: 'headerFocus', code: 'type' }]);
  const problems: BrandFieldProblem[] = [];
  unknownKeys(raw, ['x', 'y'], 'headerFocus', problems);
  const percent = (key: 'x' | 'y'): number => {
    const value = raw[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100) {
      return value;
    }
    problems.push({
      path: `headerFocus.${key}`,
      code: value === undefined ? 'required' : typeof value === 'number' ? 'range' : 'type',
    });
    return BRAND_FOCUS_CENTRE;
  };
  const focus = { x: percent('x'), y: percent('y') };
  return problems.length > 0 ? err(problems) : ok(focus);
}

const FINGERPRINT = /^[0-9a-f]{64}$/;

/**
 * The translations of a page save: a list of `{ locale, summary, sourceFingerprint? }`. A language
 * that is not in the list keeps its text; `summary: null` (or empty) removes it, and `summary` left
 * out is refused, so a text never goes by accident. A language must be one the Market writes texts
 * in (`writable`) and not the brand's source language, whose text is the brand's own `summary`.
 * Problems name the language (`texts.fa.summary`).
 */
export function parseBrandTexts(
  raw: unknown,
  rules: {
    readonly writable: readonly string[];
    readonly sourceLocale: string;
    readonly isBlocked?: (text: string) => boolean;
  },
): Result<readonly BrandTextInput[], readonly BrandFieldProblem[]> {
  if (!Array.isArray(raw)) return err([{ path: 'texts', code: 'type' }]);
  if (raw.length > rules.writable.length) return err([{ path: 'texts', code: 'too-many' }]);
  const problems: BrandFieldProblem[] = [];
  const texts: BrandTextInput[] = [];
  for (const [index, item] of (raw as readonly unknown[]).entries()) {
    const at = `texts.${index}`;
    if (!isRecord(item)) {
      problems.push({ path: at, code: 'type' });
      continue;
    }
    const locale = item['locale'];
    if (typeof locale !== 'string') {
      problems.push({ path: `${at}.locale`, code: locale === undefined ? 'required' : 'type' });
      continue;
    }
    if (locale === rules.sourceLocale) {
      problems.push({ path: `${at}.locale`, code: 'source-language' });
      continue;
    }
    if (!rules.writable.includes(locale)) {
      problems.push({ path: `${at}.locale`, code: 'not-writable' });
      continue;
    }
    if (texts.some((text) => text.locale === locale)) {
      problems.push({ path: `${at}.locale`, code: 'duplicate' });
      continue;
    }
    const base = `texts.${locale}`;
    unknownKeys(item, ['locale', 'summary', 'sourceFingerprint'], base, problems);
    const path = `${base}.summary`;
    if (item['summary'] === undefined) problems.push({ path, code: 'required' });
    const summary = optionalText(item['summary'], path, BRAND_SUMMARY_MAX, problems);
    if (
      summary !== null &&
      rules.isBlocked?.(summary) === true &&
      !problems.some((problem) => problem.path === path)
    ) {
      problems.push({ path, code: 'blocked-term' });
    }
    const fingerprint = item['sourceFingerprint'] ?? null;
    if (
      fingerprint !== null &&
      (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint))
    ) {
      problems.push({ path: `${base}.sourceFingerprint`, code: 'format' });
    }
    texts.push({ locale, summary, sourceFingerprint: fingerprint as string | null });
  }
  return problems.length > 0 ? err(problems) : ok(texts);
}

export interface BrandState {
  readonly id: Id<'Brand'>;
  readonly slug: string;
  readonly name: string;
  readonly nameKey: string;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  readonly headerImageId: string | null;
  /** The point of the header picture every crop keeps in view. */
  readonly headerFocus: BrandFocus;
  /** The short description in {@link summaryLocale}, the text every translation is made from. */
  readonly summary: string | null;
  /** The language `summary` is written in: the default one of the Market that made the brand. */
  readonly summaryLocale: string;
  /** When `summary` last changed; null when it never did since this is recorded. */
  readonly summaryChangedAt: Temporal.Instant | null;
  /** The search texts, always English. */
  readonly seo: BrandSeo;
  readonly originCountry: string | null;
  readonly status: BrandStatus;
  /** The seller who proposed it; null for an admin-created or backfilled brand. */
  readonly proposedBySellerId: Id<'Seller'> | null;
  /** The admin account that created or approved it; null while a draft and for a backfilled brand. */
  readonly approvedBy: Id<'Account'> | null;
  /** Set exactly when a merge archived the brand: the brand that took its products. */
  readonly mergedIntoId: Id<'Brand'> | null;
  /**
   * The admin's optional note when it archived the brand (a proposal turned down or a live brand
   * retired), for the proposing seller's notice. Null otherwise, also for a merge, unless the brand
   * was archived with a reason before it was merged. Kept out of
   * the audit log and out of every decision.
   */
  readonly archiveReason: string | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  /** Optimistic version: 1 at insert, one more per change. */
  readonly version: number;
}

/** Why a command was refused: a stable code, never data. */
export type BrandRefusal =
  | { readonly code: 'brand.slug-invalid' }
  | { readonly code: 'brand.slug-locked' }
  | { readonly code: 'brand.not-draft' }
  | { readonly code: 'brand.archived' }
  | { readonly code: 'brand.already-archived' }
  | { readonly code: 'brand.archive-reason-invalid' }
  | { readonly code: 'brand.merge-into-itself' }
  | { readonly code: 'brand.merge-target-not-active' }
  | { readonly code: 'brand.merge-source-archived' }
  | { readonly code: 'brand.merge-not-current' }
  | { readonly code: 'brand.not-archived' }
  | { readonly code: 'brand.restore-merged' };

/** Who created the brand. */
export type BrandOrigin =
  | { readonly kind: 'admin'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> };

/**
 * The brand aggregate. State is immutable; a command returns the next state through a new
 * instance, so a repository compares `persistedVersion` with the state's version.
 */
export class Brand {
  readonly #state: BrandState;
  readonly #persistedVersion: number | null;

  private constructor(state: BrandState, persistedVersion: number | null) {
    this.#state = Object.freeze({ ...state });
    this.#persistedVersion = persistedVersion;
  }

  get state(): BrandState {
    return this.#state;
  }

  /** The version the row had when it was read; null for a brand that was never stored. */
  get persistedVersion(): number | null {
    return this.#persistedVersion;
  }

  /** Whether the state differs from the stored row. */
  get hasChanges(): boolean {
    return this.#persistedVersion === null || this.#state.version !== this.#persistedVersion;
  }

  static restore(state: BrandState): Brand {
    return new Brand(state, state.version);
  }

  /**
   * A new brand. An admin's brand is `active` at once and records the admin as its approver; a
   * seller's is a `draft` proposal. The slug is the one given (when valid) or the one `slug`
   * suggests from the name; the caller makes it unique.
   */
  static create(input: {
    readonly id: Id<'Brand'>;
    readonly content: BrandContent;
    readonly slug: string;
    readonly origin: BrandOrigin;
    /** The default language of the Market the brand is made in. */
    readonly summaryLocale: string;
    readonly now: Temporal.Instant;
  }): Result<Brand, BrandRefusal> {
    if (!isBrandSlug(input.slug)) return err({ code: 'brand.slug-invalid' });
    const { content, origin } = input;
    return ok(
      new Brand(
        {
          id: input.id,
          slug: input.slug,
          name: content.name,
          nameKey: brandNameKey(content.name),
          logoImageId: content.logoImageId,
          logoAlt: content.logoAlt,
          headerImageId: content.headerImageId,
          headerFocus: { x: BRAND_FOCUS_CENTRE, y: BRAND_FOCUS_CENTRE },
          summary: content.summary,
          summaryLocale: input.summaryLocale,
          summaryChangedAt: content.summary === null ? null : input.now,
          seo: { title: null, description: null, noindex: false },
          originCountry: content.originCountry,
          status: origin.kind === 'admin' ? 'active' : 'draft',
          proposedBySellerId: origin.kind === 'seller' ? origin.sellerId : null,
          approvedBy: origin.kind === 'admin' ? origin.accountId : null,
          mergedIntoId: null,
          archiveReason: null,
          createdAt: input.now,
          updatedAt: input.now,
          version: 1,
        },
        null,
      ),
    );
  }

  /**
   * Replaces the content of a draft or active brand. The slug changes only while the brand is a
   * draft: once public, its URL stays. An archived brand is final. `seo` and `focus` left out stay
   * as they are, except that a new header picture starts at the centre.
   */
  edit(input: {
    readonly content: BrandContent;
    readonly slug?: string;
    readonly seo?: BrandSeo;
    readonly focus?: BrandFocus;
    readonly now: Temporal.Instant;
  }): Result<Brand, BrandRefusal> {
    const state = this.#state;
    if (state.status === 'archived') return err({ code: 'brand.archived' });
    let slug = state.slug;
    if (input.slug !== undefined && input.slug !== state.slug) {
      if (state.status !== 'draft') return err({ code: 'brand.slug-locked' });
      if (!isBrandSlug(input.slug)) return err({ code: 'brand.slug-invalid' });
      slug = input.slug;
    }
    const { content } = input;
    return ok(
      this.#next({
        slug,
        name: content.name,
        nameKey: brandNameKey(content.name),
        logoImageId: content.logoImageId,
        logoAlt: content.logoAlt,
        headerImageId: content.headerImageId,
        headerFocus:
          input.focus ??
          (content.headerImageId === state.headerImageId
            ? state.headerFocus
            : { x: BRAND_FOCUS_CENTRE, y: BRAND_FOCUS_CENTRE }),
        summary: content.summary,
        summaryChangedAt: content.summary === state.summary ? state.summaryChangedAt : input.now,
        seo: input.seo ?? state.seo,
        originCountry: content.originCountry,
        updatedAt: input.now,
      }),
    );
  }

  /**
   * Something kept beside a draft or active brand changed (its other spellings, its translations): the brand gets a new version,
   * so an editor that read the old ones is told to reload. An archived brand is final.
   */
  besideChanged(input: { readonly now: Temporal.Instant }): Result<Brand, BrandRefusal> {
    if (this.#state.status === 'archived') return err({ code: 'brand.archived' });
    return ok(this.#next({ updatedAt: input.now }));
  }

  /** The editable content as it is now: what a page save that sends no `content` keeps. */
  get content(): BrandContent {
    const { name, summary, originCountry, logoImageId, logoAlt, headerImageId } = this.#state;
    return { name, summary, originCountry, logoImageId, logoAlt, headerImageId };
  }

  /** `draft` to `active` by an admin: the approval of a proposal. */
  approve(input: {
    readonly accountId: Id<'Account'>;
    readonly now: Temporal.Instant;
  }): Result<Brand, BrandRefusal> {
    if (this.#state.status !== 'draft') return err({ code: 'brand.not-draft' });
    return ok(this.#next({ status: 'active', approvedBy: input.accountId, updatedAt: input.now }));
  }

  /**
   * `draft` or `active` to `archived`. A draft proposal that is turned down is archived too. The
   * optional reason follows {@link brandArchiveReasonOf}; an invalid one refuses the command.
   */
  archive(input: {
    readonly now: Temporal.Instant;
    readonly reason?: string | null;
  }): Result<Brand, BrandRefusal> {
    if (this.#state.status === 'archived') return err({ code: 'brand.already-archived' });
    const reason = brandArchiveReasonOf(input.reason);
    if (!reason.ok) return err({ code: 'brand.archive-reason-invalid' });
    return ok(
      this.#next({ status: 'archived', archiveReason: reason.value, updatedAt: input.now }),
    );
  }

  /**
   * `archived` back to what the brand was (brands upgrade PR 2.3): a brand an admin approved, or one
   * no seller proposed (a backfilled brand), is `active` again; a seller's proposal that was turned
   * down is a `draft` again. The archive reason goes. A merged brand only comes back through the
   * Undo of its merge (`brand.restore-merged`). The caller checks that its name and spellings are
   * still free.
   */
  bringBack(input: { readonly now: Temporal.Instant }): Result<Brand, BrandRefusal> {
    const state = this.#state;
    if (state.status !== 'archived') return err({ code: 'brand.not-archived' });
    if (state.mergedIntoId !== null) return err({ code: 'brand.restore-merged' });
    const status =
      state.approvedBy === null && state.proposedBySellerId !== null ? 'draft' : 'active';
    return ok(this.#next({ status, archiveReason: null, updatedAt: input.now }));
  }

  /**
   * Archives this brand because its products moved to `target`. Allowed for a draft or active
   * source. An archived source only when it was already merged into this same target (a repeat
   * moves the products of a Market that was not served the first time, and changes nothing here),
   * or when it was archived without a merge and `takenByTarget`: the target took its name or one
   * of its spellings since, so it cannot be restored. It keeps its archive reason for an Undo.
   * The target must be active and another brand.
   */
  mergeInto(input: {
    readonly target: BrandState;
    readonly takenByTarget?: boolean;
    readonly now: Temporal.Instant;
  }): Result<Brand, BrandRefusal> {
    const state = this.#state;
    const { target } = input;
    if (target.id === state.id) return err({ code: 'brand.merge-into-itself' });
    if (target.status !== 'active') return err({ code: 'brand.merge-target-not-active' });
    if (state.status === 'archived') {
      if (state.mergedIntoId === target.id) return ok(this);
      if (state.mergedIntoId !== null || input.takenByTarget !== true) {
        return err({ code: 'brand.merge-source-archived' });
      }
    }
    return ok(this.#next({ status: 'archived', mergedIntoId: target.id, updatedAt: input.now }));
  }

  /**
   * Undoes the merge into `targetId` (brands upgrade PR 2.1): the brand is archived with
   * `mergedIntoId` the target, and goes back to the status it had before the merge (a seller's
   * proposal to `draft`, a live brand to `active`; one archived already stays archived, with its
   * reason, and can be restored again). Any other state means the merge is no longer
   * what this brand stands on: `brand.merge-not-current`.
   */
  undoMerge(input: {
    readonly targetId: Id<'Brand'>;
    readonly priorStatus: BrandStatus;
    readonly now: Temporal.Instant;
  }): Result<Brand, BrandRefusal> {
    const state = this.#state;
    if (state.status !== 'archived' || state.mergedIntoId !== input.targetId) {
      return err({ code: 'brand.merge-not-current' });
    }
    return ok(
      this.#next({
        status: input.priorStatus,
        mergedIntoId: null,
        archiveReason: input.priorStatus === 'archived' ? state.archiveReason : null,
        updatedAt: input.now,
      }),
    );
  }

  #next(changes: Partial<BrandState>): Brand {
    return new Brand(
      { ...this.#state, ...changes, version: this.#state.version + 1 },
      this.#persistedVersion,
    );
  }
}

/**
 * The alias a merge records for the source: its name, unless the target already answers to that
 * spelling. (The source's own aliases move to the target as they are.) Null when none is needed.
 */
export function aliasForMergedName(sourceName: string, targetName: string): string | null {
  return sameBrandSpelling(sourceName, targetName) ? null : sourceName;
}

/**
 * The text of a revision's `brand` attribute, trimmed, or null when there is none (or it is not
 * plain text, as in a localizable attribute): what a publish hands to the brand resolver.
 */
export function brandValueOf(attributeValues: Readonly<Record<string, unknown>>): string | null {
  const value = attributeValues['brand'];
  if (typeof value !== 'string') return null;
  const tidy = tidyBrandName(value);
  return tidy === '' ? null : tidy;
}

const FIRST_LETTER = /^[A-Z]$/;

/** The section letter of a name: its first letter without accents in upper case, else `#`. */
export function azLetterOf(name: string): string {
  const first = name
    .trim()
    .normalize('NFKD')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .charAt(0)
    .toUpperCase();
  return FIRST_LETTER.test(first) ? first : '#';
}

/**
 * Brands grouped for the A to Z page: sections `A` to `Z` in order, then `#`; a section holds its
 * brands by name without regard to case or accents, then by slug. Empty sections are left out.
 */
export function groupBrandsAZ<T extends { readonly name: string; readonly slug: string }>(
  brands: readonly T[],
): readonly { readonly letter: string; readonly brands: readonly T[] }[] {
  const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  const sorted = [...brands].sort(
    (a, b) => collator.compare(a.name, b.name) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  const sections = new Map<string, T[]>();
  for (const brand of sorted) {
    const letter = azLetterOf(brand.name);
    const list = sections.get(letter) ?? [];
    list.push(brand);
    sections.set(letter, list);
  }
  const letters = [...sections.keys()].sort((a, b) =>
    a === '#' ? 1 : b === '#' ? -1 : a < b ? -1 : a > b ? 1 : 0,
  );
  return letters.map((letter) => ({ letter, brands: sections.get(letter)! }));
}
