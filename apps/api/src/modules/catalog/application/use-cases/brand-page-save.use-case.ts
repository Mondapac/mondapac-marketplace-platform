import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandAliasesChangedAudit, BrandEditedAudit } from '../../domain/audit';
import {
  isBrandSlug,
  parseBrandContent,
  parseBrandFocus,
  parseBrandSeo,
  parseBrandTexts,
  type BrandContent,
  type BrandFieldProblem,
  type BrandFocus,
  type BrandRefusal,
  type BrandSeo,
  type BrandState,
  type BrandTextInput,
} from '../../domain/brand';
import {
  ALIAS_SAVE_TIMEOUT_MS,
  applyAliases,
  parseAliasList,
  planAliases,
  type AliasOutcome,
  type AliasPlan,
  type AliasRefusal,
} from '../brands/brand-alias-change';
import { brandChanges } from '../brands/brand-changes';
import { renamedLikeAnother, type NearDuplicate } from '../brands/brand-name-check';
import { wrongBrandPictures } from '../brands/brand-pictures';
import {
  brandSourceFingerprint,
  brandTextViewOf,
  brandTranslationCounts,
  type BrandTextView,
  type BrandTranslationCounts,
} from '../brands/brand-texts';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  invalid,
  invalidFields,
  versionOf,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import type { BrandImageStore } from '../ports/brand-image.store';
import type { BrandTextRecord } from '../ports/brand.reader';
import type { BrandRepository } from '../ports/brand.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';

export interface BrandPageSaveInput {
  readonly brandId?: unknown;
  /** The version the admin saw. */
  readonly version?: unknown;
  /** The whole content, as `brand.edit` reads it (a field left out is cleared). */
  readonly content?: unknown;
  /** Translations: only the languages named change. */
  readonly texts?: unknown;
  /** The whole search texts. */
  readonly seo?: unknown;
  readonly headerFocus?: unknown;
  /** The whole list of other spellings. */
  readonly aliases?: unknown;
}

export interface BrandPageSaveOutput extends AliasOutcome {
  readonly brand: BrandView;
  readonly aliases: readonly string[];
  readonly texts: readonly BrandTextView[];
  readonly translations: BrandTranslationCounts;
}

export type BrandPageSaveFailure =
  | BrandRefusal
  | NearDuplicate
  | AliasRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.slug-taken' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | ValidationFailure;

export interface BrandPageSaveDependencies {
  readonly brandImages: BrandImageStore;
  /** The Market's content filter: public text with a blocked term is refused. */
  readonly contentFilter: ContentFilter;
  /** The languages texts may be written in (Draft and Published). */
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

const PARTS = ['content', 'texts', 'seo', 'headerFocus', 'aliases'] as const;
const CONTENT_KEYS = [
  'name',
  'slug',
  'summary',
  'originCountry',
  'logoImageId',
  'logoAlt',
  'headerImageId',
] as const;
const NO_ALIAS_CHANGE: AliasOutcome = {
  added: 0,
  removed: 0,
  productsLinked: 0,
  moreToLink: false,
};

/** The parts that can be read without the brand; `texts` needs its source language. */
interface ReadParts {
  readonly content: BrandContent | null;
  readonly slug: string | null;
  readonly seo: BrandSeo | null;
  readonly focus: BrandFocus | null;
  readonly aliases: readonly string[] | null;
  readonly problems: readonly BrandFieldProblem[];
}

/** The translations one save writes and removes. */
interface TextPlan {
  readonly write: readonly { readonly locale: string; summary: string; fingerprint: string }[];
  readonly remove: readonly string[];
}

/**
 * `brand.page-save` (brands upgrade PR 3.1): the brand page's one Save. The content, the
 * translations, the search texts, the header focus point and the other spellings go in one request
 * with one version and are saved in one unit: all of it or nothing. A part left out is untouched,
 * so a change of one part (one translation) sends only that part.
 *
 * Translations: a language that is not named keeps its text; `summary: null` removes it. Each text
 * remembers which source text it was made from, by the fingerprint the server gave: one named in
 * `sourceFingerprint` must be the present source's or the one the text already has. A changed text
 * without one is made from the source text of this same save. A text sent again unchanged without a
 * fingerprint changes nothing; with the present one it is confirmed as still correct.
 *
 * Content, pictures and spellings follow the rules of `brand.edit` and `brand.aliases-set`. A save
 * that changes nothing keeps the version. An archived brand is final. Rule: the key
 * `catalog.brand.edit` and the admin population.
 */
export class BrandPageSave extends UseCase<
  BrandPageSaveInput,
  BrandPageSaveOutput,
  BrandPageSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-page-save',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandPageSave');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandPageSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandPageSaveInput,
  ): Promise<Result<BrandPageSaveOutput, BrandPageSaveFailure>> {
    const result = await this.#save(context, input);
    this.#logger.log({
      msg: 'catalog.brand-page-save',
      code: result.ok ? 'saved' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #save(
    context: CallContext,
    input: BrandPageSaveInput,
  ): Promise<Result<BrandPageSaveOutput, BrandPageSaveFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['brandId', 'version', ...PARTS]);
    if (!body.ok) return body;
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    if (PARTS.every((part) => body.value[part] === undefined)) return invalid('body', 'required');
    const { market } = context;
    const isBlocked = (text: string): boolean => this.deps.contentFilter.isBlocked(market, text);
    const parts = readParts(body.value, isBlocked);
    const rawTexts = body.value['texts'];

    try {
      return await this.deps.unitOfWork.run<BrandPageSaveOutput, BrandPageSaveFailure>(
        market,
        async () => {
          const { brands } = this.deps;
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          const before = found.state;
          if (before.version !== version.value) return err({ code: 'conflict.stale' } as const);
          if (before.status === 'archived') return err({ code: 'brand.archived' } as const);

          const writable = this.deps.policy.locales(market).supported;
          const texts =
            rawTexts === undefined
              ? ok<readonly BrandTextInput[]>([])
              : parseBrandTexts(rawTexts, {
                  writable,
                  sourceLocale: before.summaryLocale,
                  isBlocked,
                });
          const problems = [...parts.problems, ...(texts.ok ? [] : texts.error)];
          if (problems.length > 0) return invalidFields(problems);

          const now = this.deps.clock.now();
          const next = found.edit({
            content: parts.content ?? found.content,
            ...(parts.slug === null ? {} : { slug: parts.slug }),
            ...(parts.seo === null ? {} : { seo: parts.seo }),
            ...(parts.focus === null ? {} : { focus: parts.focus }),
            now,
          });
          if (!next.ok) return err(next.error);
          const after = next.value.state;

          const twin = await renamedLikeAnother(brands, market, before, after.name);
          if (twin !== null) return err(twin);
          const pictures = await wrongBrandPictures(this.deps.brandImages, market, after, before);
          if (pictures !== null) return invalidFields(underContent(pictures.fields));

          const stored = await brands.textsOf(market, id.value);
          const textPlan = planTexts(texts.ok ? texts.value : [], stored, before, after);
          if (!textPlan.ok) return invalidFields(textPlan.error);
          const aliasPlan: Result<AliasPlan, AliasRefusal> =
            parts.aliases === null
              ? ok({ added: [], removed: [] })
              : await planAliases(brands, market, after, parts.aliases);
          if (!aliasPlan.ok) return aliasPlan;

          const textsChanged = textPlan.value.write.length + textPlan.value.remove.length > 0;
          const changes = { ...brandChanges(before, after), textsChanged };
          const edited = Object.values(changes).some(Boolean);
          const respelled = aliasPlan.value.added.length + aliasPlan.value.removed.length > 0;
          if (!edited && !respelled) {
            return ok(await this.#answer(context, before, writable, NO_ALIAS_CHANGE));
          }

          // The brand row first: its version check settles two saves at once before anything else.
          const saved = await brands.save(market, next.value);
          if (saved !== null) return err({ code: saved } as const);
          await this.#writeTexts(context, id.value, textPlan.value, accountId, now);
          const aliases = respelled
            ? await applyAliases(brands, market, after, aliasPlan.value, now)
            : ok(NO_ALIAS_CHANGE);
          if (!aliases.ok) return aliases;
          if (edited) {
            await this.deps.audit.record(
              context,
              BrandEditedAudit.entry(after.id, {
                before: { status: before.status },
                after: { status: after.status, ...changes },
              }),
            );
          }
          if (respelled) {
            await this.deps.audit.record(
              context,
              BrandAliasesChangedAudit.entry(after.id, {
                after: {
                  added: aliases.value.added,
                  removed: aliases.value.removed,
                  productsLinked: aliases.value.productsLinked,
                },
              }),
            );
          }
          return ok(await this.#answer(context, after, writable, aliases.value));
        },
        { timeoutMs: ALIAS_SAVE_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }

  async #writeTexts(
    context: CallContext,
    brandId: Id<'Brand'>,
    plan: TextPlan,
    updatedBy: Id<'Account'>,
    updatedAt: BrandTextRecord['updatedAt'],
  ): Promise<void> {
    for (const text of plan.write) {
      await this.deps.brands.saveText(context.market, brandId, {
        locale: text.locale,
        summary: text.summary,
        sourceFingerprint: text.fingerprint,
        updatedAt,
        updatedBy,
      });
    }
    await this.deps.brands.removeTexts(context.market, brandId, plan.remove);
  }

  async #answer(
    context: CallContext,
    brand: BrandState,
    writable: readonly string[],
    aliases: AliasOutcome,
  ): Promise<BrandPageSaveOutput> {
    const { brands } = this.deps;
    const texts = await brands.textsOf(context.market, brand.id);
    return {
      brand: viewOf(brand),
      aliases: await brands.aliasesOf(context.market, brand.id),
      texts: texts.map((text) => brandTextViewOf(text, brand)),
      translations: brandTranslationCounts(brand, texts, writable),
      ...aliases,
    };
  }
}

/** Problems of the content part, named as the request nests it. */
const underContent = (fields: readonly BrandFieldProblem[]): BrandFieldProblem[] =>
  fields.map(({ path, code }) => ({ path: `content.${path}`, code }));

/** Reads every part that was sent and gathers the problems of all of them. */
function readParts(
  body: Readonly<Record<string, unknown>>,
  isBlocked: (text: string) => boolean,
): ReadParts {
  const problems: BrandFieldProblem[] = [];
  const read = <T>(
    part: string,
    parse: (raw: unknown) => Result<T, readonly BrandFieldProblem[]>,
  ): T | null => {
    if (body[part] === undefined) return null;
    const parsed = parse(body[part]);
    if (parsed.ok) return parsed.value;
    problems.push(...parsed.error);
    return null;
  };
  let slug: string | null = null;
  const content = read<BrandContent>('content', (raw) => {
    const record = closedInput(raw, CONTENT_KEYS);
    if (!record.ok) {
      return err(
        record.error.fields.map(({ path, code }) => ({
          path: path === 'body' ? 'content' : `content.${path}`,
          code,
        })),
      );
    }
    const parsed = parseBrandContent(record.value, isBlocked);
    const wanted = record.value['slug'];
    const badSlug = wanted !== undefined && wanted !== null && !isBrandSlug(wanted);
    if (typeof wanted === 'string' && !badSlug) slug = wanted;
    if (parsed.ok && !badSlug) return parsed;
    return err([
      ...underContent(parsed.ok ? [] : parsed.error),
      ...(badSlug ? [{ path: 'content.slug', code: 'format' }] : []),
    ]);
  });
  const seo = read('seo', (raw) => parseBrandSeo(raw, isBlocked));
  const focus = read('headerFocus', parseBrandFocus);
  const aliases = read<readonly string[]>('aliases', (raw) => {
    const parsed = parseAliasList(raw);
    return parsed.ok ? parsed : err(parsed.error.fields);
  });
  return { content, slug, seo, focus, aliases, problems };
}

/** What the named translations change, and which source text each one was made from. */
function planTexts(
  wanted: readonly BrandTextInput[],
  stored: readonly BrandTextRecord[],
  before: BrandState,
  after: BrandState,
): Result<TextPlan, readonly BrandFieldProblem[]> {
  const savedSource = brandSourceFingerprint(before);
  const newSource = brandSourceFingerprint(after);
  const problems: BrandFieldProblem[] = [];
  const write: TextPlan['write'][number][] = [];
  const remove: string[] = [];
  for (const { locale, summary, sourceFingerprint } of wanted) {
    const own = stored.find((text) => text.locale === locale);
    if (summary === null) {
      if (own !== undefined) remove.push(locale);
      continue;
    }
    if (
      sourceFingerprint !== null &&
      ![savedSource, newSource, own?.sourceFingerprint].includes(sourceFingerprint)
    ) {
      problems.push({ path: `texts.${locale}.sourceFingerprint`, code: 'unknown' });
      continue;
    }
    const same = own?.summary === summary;
    const fingerprint = sourceFingerprint ?? (same ? own.sourceFingerprint : newSource);
    if (same && fingerprint === own.sourceFingerprint) continue;
    write.push({ locale, summary, fingerprint });
  }
  return problems.length > 0 ? err(problems) : ok({ write, remove });
}
