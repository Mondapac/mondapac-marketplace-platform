import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OpenChangeReviews } from '../../../system-requests';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import {
  MAX_UNIT_TIMEOUT_MS,
  type UnitOfWork,
} from '../../../../platform/unit-of-work/unit-of-work';
import {
  AttributeStartingNamesAddedAudit,
  PlatformCategoryStartingNamesAddedAudit,
} from '../../domain/audit';
import {
  siblingNameClashes,
  type CategoryText,
  type EditableCategory,
} from '../../domain/category-edit';
import { MAX_TREE_NODES } from '../../domain/category-tree';
import { CATALOGUE_REVIEW_AREA } from '../catalogue-review';
import { ATTRIBUTE_LOAD_MAX } from '../attributes/attribute-admin-views';
import { announceChanged } from '../categories/category-editor';
import {
  MAX_CHECK_TEXTS,
  type CheckClaimText,
  type CheckedText,
} from '../claim-text/check-claim-text.service';
import type { SeedClaimRefusal } from '../claim-text/seed-claim-check';
import type {
  AttributeAdminReader,
  AttributeDefinitionRecord,
} from '../ports/attribute-admin.reader';
import type { AttributeDefinitionStore } from '../ports/attribute-definition.store';
import type { AttributeRelaxationStore } from '../ports/attribute-relaxation.store';
import type { CertificateWords } from '../ports/certificate-words';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryEditStore } from '../ports/category-edit.store';
import type { StartingNameFlags } from '../ports/starting-name-flags';
import {
  namedEntryKey,
  type NamedEntry,
  type NamesOnceGiven,
  type StartingName,
  type StartingNames,
  type StartingNamesSource,
} from '../ports/starting-names';

export interface AddStartingNamesOutput {
  /** Categories and attributes that got a new revision with the names; 0 once all have them. */
  readonly categories: number;
  readonly attributes: number;
  /** Names the claim-text check found a certificate's word in: they are not written. */
  readonly refused: number;
  /** An admin saved one of them during the run, or a second admin still decides about it, or the words of the certificates are not there: a later run does it. */
  readonly waiting: number;
}

export type AddStartingNamesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'starting-names.catalog-too-large' }
  | Pick<SeedClaimRefusal, 'code'>;

export interface AddStartingNamesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly startingNames: StartingNamesSource;
  readonly certificateWords: CertificateWords;
  readonly namesOnceGiven: NamesOnceGiven;
  readonly nameFlags: StartingNameFlags;
  readonly store: CategoryEditStore;
  readonly attributeStore: AttributeDefinitionStore;
  readonly attributeAdminReader: AttributeAdminReader;
  readonly relaxations: AttributeRelaxationStore;
  readonly openReviews: OpenChangeReviews;
  readonly check: CheckClaimText;
  readonly policy: CatalogMarketPolicy;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** A unit writes this many categories, so that it stays well within its time. */
const CATEGORIES_PER_UNIT = 25;

/** A text that an entry lacks, and what it needs to be written. */
interface Gap {
  readonly entry: NamedEntry;
  /** The entry as the review list of the release names it. */
  readonly ref: string;
  readonly text: string;
  readonly checked: CheckedText;
}

/** What a part of the run did; `given`: the {@link namedEntryKey} of each name it wrote. */
interface Written {
  readonly written: number;
  readonly waiting: number;
  readonly given: readonly string[];
}

interface Catalogue {
  readonly categories: readonly EditableCategory[];
  readonly attributes: readonly AttributeDefinitionRecord[];
}

/**
 * Gives the seeded categories, attributes and values their names in the languages that a Market
 * starts with (ADR-0068 decision 5, as amended). Rule `system`. The names come with the release,
 * and an entry gets one only when its English is still the English the name was written for, the
 * Market has the language, and the entry never had a name in it: what a person wrote, changed or
 * took away stays. Each name passes the claim-text check as the system, which cannot answer for a
 * language before every certificate type has its words in it: this asks certification to write them
 * first, and a language that still lacks some waits for a later run. A name with a certificate's word in it is left out. An entry gets all its
 * languages in one revision, whose author is the seed. What the release's review list names gets the
 * mark "Needs human review" right after it was written. Safe to run again and beside another worker.
 */
export class AddStartingNames extends UseCase<
  Record<string, never>,
  AddStartingNamesOutput,
  AddStartingNamesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.add-starting-names',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('AddStartingNames');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddStartingNamesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<AddStartingNamesOutput, AddStartingNamesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const nothing = { categories: 0, attributes: 0, refused: 0, waiting: 0 };
    let locales: { readonly default: string; readonly supported: readonly string[] };
    try {
      locales = this.deps.policy.locales(market);
    } catch {
      return err({ code: 'seed.claim-text-unavailable' });
    }
    const names = this.deps.startingNames
      .forMarket(market)
      .filter(
        ({ language }) => language !== locales.default && locales.supported.includes(language),
      );
    if (names.length === 0) return ok(nothing);
    const found = await this.#gaps(market, names, locales.default);
    if (!found.ok) return found;
    if (found.value.length === 0) return ok(nothing);
    // The certificates get their words first: without them no text of the language can be checked.
    const checkable = new Set<string>();
    for (const language of new Set(found.value.map(({ entry }) => entry.language))) {
      if (await this.deps.certificateWords.ready(context, language)) checkable.add(language);
    }
    const gaps = found.value.filter(({ entry }) => checkable.has(entry.language));
    if (gaps.length === 0) return err({ code: 'seed.claim-text-unavailable' });
    const clean = await this.#clean(context, gaps);
    if (!clean.ok) return clean;
    const words = new Map(clean.value.map((gap) => [namedEntryKey(gap.entry), gap.text]));
    const languages = names.map(({ language }) => language);
    const categories = await this.#categories(context, names, words, locales.default);
    const attributes = await this.#attributes(context, clean.value, words, languages);
    const given = new Set([...categories.given, ...attributes.given]);
    for (const { language, review } of names) {
      const refs = clean.value
        .filter(({ entry, ref }) => entry.language === language && review.has(ref))
        .filter(({ entry }) => given.has(namedEntryKey(entry)))
        .map(({ ref }) => ref);
      if (refs.length > 0) await this.deps.nameFlags.flag(context, language, refs);
    }
    return ok({
      categories: categories.written,
      attributes: attributes.written,
      refused: gaps.length - clean.value.length,
      waiting: categories.waiting + attributes.waiting + found.value.length - gaps.length,
    });
  }

  /** The texts the catalogue lacks and never had, in one read-only unit. */
  async #gaps(
    market: MarketContext,
    names: readonly StartingNames[],
    english: string,
  ): Promise<Result<readonly Gap[], AddStartingNamesFailure>> {
    const { unitOfWork, store, attributeAdminReader, namesOnceGiven } = this.deps;
    return unitOfWork.run<readonly Gap[], AddStartingNamesFailure>(
      market,
      async () => {
        const categories = await store.loadAll(market, MAX_TREE_NODES + 1);
        if (categories.length > MAX_TREE_NODES) {
          return err({ code: 'starting-names.catalog-too-large' });
        }
        const attributes = await attributeAdminReader.definitions(market, ATTRIBUTE_LOAD_MAX);
        const gaps = names.flatMap((of) => gapsOf({ categories, attributes }, of, english));
        if (gaps.length === 0) return ok([]);
        const given = await namesOnceGiven.read(
          market,
          names.map(({ language }) => language),
        );
        return ok(gaps.filter(({ entry }) => !given.has(namedEntryKey(entry))));
      },
      { readOnly: true },
    );
  }

  /** The gaps whose text the claim-text check lets through. Outside any unit: it is a facade call. */
  async #clean(
    context: CallContext,
    gaps: readonly Gap[],
  ): Promise<Result<readonly Gap[], AddStartingNamesFailure>> {
    const clean: Gap[] = [];
    for (let from = 0; from < gaps.length; from += MAX_CHECK_TEXTS) {
      const part = gaps.slice(from, from + MAX_CHECK_TEXTS);
      const answer = await this.deps.check.executeAsSystem(
        context,
        part.map(({ checked }) => checked),
      );
      if (!answer.ok || answer.value.some(({ code }) => code === 'claim-text.check-unavailable')) {
        return err({ code: 'seed.claim-text-unavailable' });
      }
      part.forEach((gap, index) => {
        if (answer.value[index]?.code === 'clean') {
          clean.push(gap);
          return;
        }
        this.#logger.warn({
          msg: 'catalog.add-starting-names.claim-text',
          entry: namedEntryKey(gap.entry),
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
      });
    }
    return ok(clean);
  }

  async #categories(
    context: CallContext,
    names: readonly StartingNames[],
    words: ReadonlyMap<string, string>,
    english: string,
  ): Promise<Written> {
    const { market } = context;
    const { unitOfWork, store, openReviews } = this.deps;
    let written = 0;
    let waiting = 0;
    const given: string[] = [];
    for (let more = words.size > 0; more;) {
      try {
        const done = await unitOfWork.run<
          { written: number; more: boolean; clashed: number; keys: string[] },
          never
        >(
          market,
          async () => {
            // Read again in each unit: what an admin saved meanwhile counts.
            let nodes = await store.loadAll(market, MAX_TREE_NODES);
            let count = 0;
            let clashed = 0;
            const keys: string[] = [];
            // A second admin decides about these: a rejected edit is put back only when nothing came after it.
            const reviewed = await openReviews.openSubjects(market, CATALOGUE_REVIEW_AREA);
            for (const node of nodes) {
              const added = names.flatMap((of) => {
                const text = categoryText(node, of, english);
                const entry = { kind: 'category', id: node.id, language: of.language } as const;
                if (text === null || !words.has(namedEntryKey(entry))) return [];
                if (siblingNameClashes(nodes, node.parentId, node.id, [text]).length === 0) {
                  return [text];
                }
                clashed += 1;
                return [];
              });
              if (added.length === 0) continue;
              if (reviewed.has(node.id)) {
                clashed += 1;
                continue;
              }
              if (count === CATEGORIES_PER_UNIT)
                return ok({ written: count, more: true, clashed, keys });
              const texts = [...node.texts, ...added];
              await this.#saveCategory(context, node, texts, added.length);
              nodes = nodes.map((other) => (other.id === node.id ? { ...other, texts } : other));
              count += 1;
              keys.push(
                ...added.map(({ locale }) =>
                  namedEntryKey({ kind: 'category', id: node.id, language: locale }),
                ),
              );
            }
            return ok({ written: count, more: false, clashed, keys });
            // It runs at the start of a worker, beside every other start-up job.
          },
          { timeoutMs: MAX_UNIT_TIMEOUT_MS },
        );
        if (!done.ok) return { written, waiting, given };
        written += done.value.written;
        given.push(...done.value.keys);
        waiting = done.value.clashed;
        more = done.value.more;
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
        return { written, waiting: waiting + 1, given };
      }
    }
    return { written, waiting, given };
  }

  async #saveCategory(
    context: CallContext,
    category: EditableCategory,
    texts: readonly CategoryText[],
    languages: number,
  ): Promise<void> {
    const { store, ids, clock, audit } = this.deps;
    const version = await store.apply(context.market, {
      category,
      revisionId: ids.next<'CategoryRevision'>(),
      kind: 'details-changed',
      texts,
      patch: {},
      authorAccountId: null,
      now: clock.now(),
    });
    await audit.record(
      context,
      PlatformCategoryStartingNamesAddedAudit.entry(category.id, {
        after: { revisionNo: category.revisionNo + 1, languages },
      }),
    );
    await announceChanged(this.deps, context, category.id, version);
  }

  async #attributes(
    context: CallContext,
    gaps: readonly Gap[],
    words: ReadonlyMap<string, string>,
    languages: readonly string[],
  ): Promise<Written> {
    const { market } = context;
    const { unitOfWork, attributeStore, relaxations, openReviews, ids, clock, audit } = this.deps;
    const wanted = new Set(
      gaps.flatMap(({ entry }) => (entry.kind === 'category' ? [] : [entry.id])),
    );
    let written = 0;
    let waiting = 0;
    const given: string[] = [];
    for (const id of wanted) {
      let keys: string[] = [];
      try {
        const done = await unitOfWork.run<'written' | 'nothing' | 'waiting', never>(
          market,
          async () => {
            const found = await attributeStore.findById(market, id);
            if (found === null) return ok('nothing');
            // A second admin decides on this version: a new revision would void their question.
            if ((await relaxations.openOf(market, id)) !== null) return ok('waiting');
            const reviewed = await openReviews.openSubjects(market, CATALOGUE_REVIEW_AREA);
            if (reviewed.has(id)) return ok('waiting');
            const { state } = found;
            keys = [];
            const fill = (
              have: Readonly<Record<string, string>>,
              entryOf: (language: string) => NamedEntry,
            ): Readonly<Record<string, string>> => {
              const all = { ...have };
              for (const language of languages) {
                const key = namedEntryKey(entryOf(language));
                const text = words.get(key);
                if (text === undefined || Object.hasOwn(all, language)) continue;
                all[language] = text;
                keys.push(key);
              }
              return all;
            };
            const names = fill(state.names, (language) => ({ kind: 'attribute', id, language }));
            const options = state.options.map((option) => ({
              ...option,
              labels: fill(option.labels, (language) => ({
                kind: 'value',
                id,
                value: option.code,
                language,
              })),
            }));
            if (keys.length === 0) return ok('nothing');
            const next = found.revise({
              revisionId: ids.next<'AttributeDefinitionRevision'>(),
              names,
              options,
              material: state.material,
              isVariantOption: state.isVariantOption,
              bounds: state.bounds,
              display: state.display,
              now: clock.now(),
            });
            if (!next.ok) {
              this.#logger.warn({
                msg: 'catalog.add-starting-names.attribute-refused',
                code: next.error.code,
                attributeId: id,
                marketId: market.marketId,
                correlationId: context.correlationId,
              });
              return ok('waiting');
            }
            await attributeStore.saveSystemRevision(market, next.value);
            await audit.record(
              context,
              AttributeStartingNamesAddedAudit.entry(id, {
                after: { revisionNo: next.value.state.revisionNo, texts: keys.length },
              }),
            );
            return ok('written');
          },
          { timeoutMs: MAX_UNIT_TIMEOUT_MS },
        );
        if (!done.ok) continue;
        if (done.value === 'written') {
          written += 1;
          given.push(...keys);
        }
        if (done.value === 'waiting') waiting += 1;
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
        waiting += 1;
      }
    }
    return { written, waiting, given };
  }
}

/** Whether the words still say what the entry says in English. */
const fits = (name: StartingName, english: string | undefined | null): boolean =>
  name.english === null || name.english === english;

/** The text a category lacks in this language; null when it has one or its English is another one. */
function categoryText(
  category: EditableCategory,
  names: StartingNames,
  english: string,
): CategoryText | null {
  if (category.status !== 'active' && category.status !== 'hidden') return null;
  if (category.texts.some(({ locale }) => locale === names.language)) return null;
  const name = names.categories.get(category.slug);
  const own = category.texts.find(({ locale }) => locale === english);
  if (name === undefined || own === undefined || !fits(name, own.name)) return null;
  return {
    locale: names.language,
    name: name.text,
    shortDescription:
      name.description !== null && fits(name.description, own.shortDescription)
        ? name.description.text
        : null,
    keywords: [],
  };
}

function gapsOf(catalogue: Catalogue, names: StartingNames, english: string): readonly Gap[] {
  const { language } = names;
  const gaps: Gap[] = [];
  const add = (
    entry: NamedEntry,
    field: CheckedText['field'],
    ref: string,
    text: string,
    listed: string,
    alsoChecked = '',
  ): void => {
    // One check for a name and its description: neither is written without the other.
    const whole = alsoChecked === '' ? text : `${text}. ${alsoChecked}`;
    gaps.push({
      entry,
      ref: listed,
      text,
      checked: { field, ref: ref.slice(0, 64), locale: language, text: whole },
    });
  };
  for (const category of catalogue.categories) {
    const text = categoryText(category, names, english);
    if (text === null) continue;
    add(
      { kind: 'category', id: category.id, language },
      'platform-category.name',
      category.slug,
      text.name,
      `category:${category.slug}`,
      text.shortDescription ?? '',
    );
  }
  for (const { id, code, status, revision } of catalogue.attributes) {
    if (status === 'archived') continue;
    const name = names.attributes.get(code);
    if (
      name !== undefined &&
      !Object.hasOwn(revision.names, language) &&
      fits(name, revision.names[english])
    ) {
      add(
        { kind: 'attribute', id, language },
        'attribute-definition.name',
        code,
        name.text,
        `attribute:${code}`,
      );
    }
    const labels = names.values.get(code);
    for (const option of labels === undefined ? [] : revision.options) {
      const label = labels!.get(option.code);
      if (label === undefined || Object.hasOwn(option.labels, language)) continue;
      if (!fits(label, option.labels[english])) continue;
      add(
        { kind: 'value', id, value: option.code, language },
        'attribute-definition.option-label',
        `${code}-${option.code}`,
        label.text,
        `value:${code}/${option.code}`,
      );
    }
  }
  return gaps;
}
