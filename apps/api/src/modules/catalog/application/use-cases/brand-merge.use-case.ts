import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandMergedAudit, BrandMergedIntoAudit } from '../../domain/audit';
import { BrandMerged } from '../../domain/events';
import {
  aliasForMergedName,
  BRAND_NAME_MAX,
  brandNameKey,
  sameBrandSpelling,
  tidyBrandName,
  type BrandRefusal,
} from '../../domain/brand';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  invalid,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import type { BrandRepository } from '../ports/brand.repository';
import type { BrandMergeRun, BrandMergeStore } from '../ports/brand-merge.store';
import { ALIAS_LINK_LIMIT } from '../brands/brand-alias-change';
import { archivedSourceSpellings } from '../brands/brand-spellings';
import { similarOf, SIMILAR_LIMIT, type SimilarBrand } from './brand-create.use-case';

export interface BrandMergeInput {
  /** The brand that keeps the products and the aliases (the target). */
  readonly brandId?: unknown;
  /** Brands whose products, names and aliases move to the target; each is archived. */
  readonly sourceBrandIds?: unknown;
  /** Extra spellings that should resolve to the target from now on. */
  readonly aliases?: unknown;
}

export interface BrandMergeOutput {
  readonly brand: BrandView;
  /**
   * Each source: its merge record (the id Undo takes; null for a repeat of a merge made before
   * merges were recorded, which has no Undo), the products of this Market that moved, and those
   * without a brand that a proposal merge linked.
   */
  readonly merged: readonly {
    readonly brandId: string;
    readonly mergeId: string | null;
    readonly productsMoved: number;
    readonly productsLinked: number;
  }[];
  /** The aliases that were new, in the order they were recorded. */
  readonly aliasesAdded: readonly string[];
}

export type BrandMergeFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.alias-taken'; readonly brands: readonly SimilarBrand[] }
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

export interface BrandMergeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

const MERGE_KEYS = ['brandId', 'sourceBrandIds', 'aliases'] as const;
export const MAX_MERGE_SOURCES = 10;
export const MAX_MERGE_ALIASES = 20;
/** A merge moves every product of the Market from the sources: room for a large brand. */
const MERGE_TIMEOUT_MS = 30_000;
/** How long a merge can be undone (design brands upgrade, section 6). */
export const BRAND_MERGE_UNDO_DAYS = 30;
/** How long the seller's "joined with a listed brand" notice is held, so an Undo can cancel it. */
export const BRAND_MERGE_NOTICE_DELAY_MINUTES = 15;

/**
 * `brand.merge` (catalog brand package): an admin merges brand values into a brand. Each source
 * brand is archived into the target; its name and its aliases become aliases of the target, so the
 * old text keeps resolving; the products of the REQUEST'S Market that pointed at it now point at the
 * target. Extra `aliases` are recorded for the target too. Rule: the key `catalog.brand.edit` and
 * the admin population.
 *
 * Each source gets a merge record (brands upgrade PR 2.1) with what the merge changed on the shared
 * brands (its prior status, its own spellings, the spelling made of its name, the Duplicates rows
 * resolved) and a run of the request's Market with every product moved and its brand text key, so
 * `brand.merge-undo` can put it back for {@link BRAND_MERGE_UNDO_DAYS} days. A seller's proposal
 * also links the seller's published products without a brand that typed one of its spellings
 * (as an approval does), and its seller notice is held for
 * {@link BRAND_MERGE_NOTICE_DELAY_MINUTES} minutes (`catalog.send-brand-merge-notices` publishes it;
 * an Undo before then cancels it). The source gets its own history row (`merged-into`).
 *
 * Brands are shared by every Market but a unit sees one Market's products, so a merge moves this
 * Market's products only. The source stays archived with `mergedIntoId` set, and the same merge run
 * again by an admin of another Market moves that Market's products (a repeat changes nothing else).
 * A new run publishes `catalog.brand-merged.v1` (PR 2.2): the site's sliders, showcases and brand
 * page menus that name the source follow it.
 * The target must be active; a source may be a draft or active brand, or one archived without a
 * merge whose name or spelling the target took since (the way out of a refused Restore). Such a
 * source stays archived; its name and its set-aside spellings that no third brand holds become
 * spellings of the target, and the published products without a brand that typed one are linked.
 * The source keeps its set-aside spellings, so an Undo leaves it archived as it was. The merge
 * queue rows of the sources are resolved as merged. One unit.
 */
export class BrandMerge extends UseCase<BrandMergeInput, BrandMergeOutput, BrandMergeFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-merge',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandMerge');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandMergeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandMergeInput,
  ): Promise<Result<BrandMergeOutput, BrandMergeFailure>> {
    const result = await this.#merge(context, input);
    this.#logger.log({
      msg: 'catalog.brand-merge',
      code: result.ok ? 'merged' : result.error.code,
      ...(result.ok ? { sources: result.value.merged.length } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #merge(
    context: CallContext,
    input: BrandMergeInput,
  ): Promise<Result<BrandMergeOutput, BrandMergeFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, MERGE_KEYS);
    if (!body.ok) return body;
    const targetId = brandIdOf(body.value['brandId'], 'brandId');
    if (!targetId.ok) return err({ code: 'brand.not-found' });
    const sources = parseSources(body.value['sourceBrandIds']);
    if (!sources.ok) return sources;
    const extra = parseAliases(body.value['aliases']);
    if (!extra.ok) return extra;
    if (sources.value.length === 0 && extra.value.length === 0) {
      return invalid('sourceBrandIds', 'required');
    }
    const { market } = context;
    const { brands } = this.deps;

    try {
      return await this.deps.unitOfWork.run<BrandMergeOutput, BrandMergeFailure>(
        market,
        async () => {
          const target = await brands.findById(market, targetId.value);
          if (target === null) return err({ code: 'brand.not-found' } as const);
          if (target.state.status !== 'active') {
            return err({ code: 'brand.merge-target-not-active' } as const);
          }
          const now = this.deps.clock.now();
          const { merges } = this.deps;
          // Every source is read and checked first, so the Duplicates rows can be resolved once
          // and each merge record can say which rows it resolved.
          const loaded = [];
          for (const sourceId of sources.value) {
            const source = await brands.findById(market, sourceId);
            if (source === null) return err({ code: 'brand.not-found' } as const);
            const archived =
              source.state.status === 'archived' && source.state.mergedIntoId === null
                ? await archivedSourceSpellings(brands, market, source.state, targetId.value)
                : null;
            const next = source.mergeInto({
              target: target.state,
              takenByTarget: archived?.takenByTarget ?? false,
              now,
            });
            if (!next.ok) return err(next.error);
            loaded.push({ source, next: next.value, archived });
          }
          let resolvedNow: Id<'Brand'>[] = [];
          if (sources.value.length > 0) {
            const watched = [...sources.value, targetId.value];
            const openBefore = await merges.openCandidates(market, watched);
            await brands.resolveMerged(market, {
              sources: sources.value,
              target: targetId.value,
              accountId,
              now,
            });
            const openAfter = new Set(await merges.openCandidates(market, watched));
            resolvedNow = openBefore.filter((id) => !openAfter.has(id));
          }

          const names: string[] = [];
          const merged: {
            brandId: string;
            mergeId: string | null;
            productsMoved: number;
            productsLinked: number;
          }[] = [];
          for (const { source, next, archived } of loaded) {
            const sourceId = source.state.id;
            const repeat = source.state.status === 'archived' && archived === null;
            let run: BrandMergeRun | null = null;
            let mergeId: string | null = null;
            let linkSpellings: readonly string[] = [];
            if (repeat) {
              // The same merge run again, by an admin of another Market (or again here): it moves
              // the products of this Market that still point at the source.
              const open = await merges.openMergeOf(market, sourceId);
              if (open !== null && open.targetBrandId === targetId.value) {
                mergeId = open.id;
                run = await merges.runOf(market, open.id);
                if (run !== null && run.undoneAt !== null) {
                  return err({ code: 'brand.merge-source-archived' } as const);
                }
                if (run === null) {
                  run = this.#newRun(open.id, accountId, now, false);
                  await this.#addRun(context, run, sourceId, targetId.value);
                  await merges.saveMerge(
                    market,
                    { ...open, openRuns: open.openRuns + 1, version: open.version + 1 },
                    open.version,
                  );
                }
              }
            } else {
              const proposal =
                source.state.status === 'draft' && source.state.proposedBySellerId !== null;
              let sourceAliases = await brands.aliasesOf(market, sourceId);
              if (proposal) linkSpellings = [source.state.name, ...sourceAliases];
              await brands.save(market, next);
              await brands.moveAliases(market, sourceId, targetId.value);
              const alias = aliasForMergedName(source.state.name, target.state.name);
              const nameFree = archived?.spellings.includes(source.state.name) ?? true;
              const nameAdded =
                alias === null || !nameFree
                  ? []
                  : await brands.addAliases(market, targetId.value, [alias], now);
              names.push(...nameAdded);
              if (archived !== null) {
                linkSpellings = archived.spellings;
                sourceAliases = await brands.addAliases(
                  market,
                  targetId.value,
                  archived.spellings.filter(
                    (spelling) =>
                      !sameBrandSpelling(spelling, source.state.name) &&
                      !sameBrandSpelling(spelling, target.state.name),
                  ),
                  now,
                );
                names.push(...sourceAliases);
              }
              const id = this.deps.ids.next<'BrandMerge'>();
              mergeId = id;
              await merges.addMerge(market, {
                id,
                sourceBrandId: sourceId,
                targetBrandId: targetId.value,
                sourcePriorStatus: source.state.status,
                proposal,
                sourceAliases,
                nameAlias: nameAdded[0] ?? null,
                resolvedCandidates: resolvedNow.filter(
                  (brandId) => brandId === sourceId || brandId === targetId.value,
                ),
                mergedBy: accountId,
                mergedAt: now,
                openRuns: 1,
                undoneAt: null,
                undoneBy: null,
                version: 1,
              });
              run = this.#newRun(id, accountId, now, proposal);
              await this.#addRun(context, run, sourceId, targetId.value);
            }

            let productsMoved: number;
            let productsLinked = 0;
            if (run === null) {
              // A merge made before merges were recorded: moved as before, without an Undo.
              productsMoved = await brands.moveProducts(market, sourceId, targetId.value);
            } else {
              productsMoved = await merges.moveProducts(market, {
                runId: run.id,
                from: sourceId,
                to: targetId.value,
              });
              if (linkSpellings.length > 0) {
                // As an approval does: the published products without a brand whose text is one of
                // the proposal's (or archived brand's) spellings now resolve to the target.
                const linked = await brands.linkUnbranded(
                  market,
                  targetId.value,
                  linkSpellings,
                  ALIAS_LINK_LIMIT,
                );
                await merges.recordLinked(market, run.id, linked.ids);
                productsLinked = linked.linked;
              }
              if (productsMoved > 0 || productsLinked > 0) {
                await merges.saveRun(
                  market,
                  {
                    ...run,
                    productsMoved: run.productsMoved + productsMoved,
                    productsLinked: run.productsLinked + productsLinked,
                    version: run.version + 1,
                  },
                  run.version,
                );
              }
            }
            if (!repeat) {
              await this.deps.audit.record(
                context,
                BrandMergedIntoAudit.entry(sourceId, {
                  before: { status: source.state.status },
                  after: { status: 'archived', productsMoved },
                }),
              );
            }
            merged.push({ brandId: sourceId, mergeId, productsMoved, productsLinked });
          }
          // The extra spellings must not belong to another brand, by name or as an alias.
          const wanted: string[] = [];
          for (const alias of extra.value) {
            if (sameBrandSpelling(alias, target.state.name)) continue;
            const owners = (await brands.spellingOwners(market, alias, SIMILAR_LIMIT + 1)).filter(
              (brand) => brand.id !== targetId.value && !sources.value.includes(brand.id),
            );
            if (owners.length > 0) {
              return err({
                code: 'brand.alias-taken',
                brands: owners.slice(0, SIMILAR_LIMIT).map(similarOf),
              } as const);
            }
            wanted.push(alias);
          }
          const aliasesAdded = await brands.addAliases(market, targetId.value, wanted, now);
          await this.deps.audit.record(
            context,
            BrandMergedAudit.entry(targetId.value, {
              after: {
                sourceCount: merged.length,
                productsMoved: merged.reduce((sum, row) => sum + row.productsMoved, 0),
                aliasesAdded: names.length + aliasesAdded.length,
              },
            }),
          );
          return ok({
            brand: viewOf(target.state),
            merged,
            aliasesAdded: [...names, ...aliasesAdded],
          });
        },
        { timeoutMs: MERGE_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }

  /** Stores a new run and tells the Market's other modules, in the open unit. */
  async #addRun(
    context: CallContext,
    run: BrandMergeRun,
    sourceBrandId: Id<'Brand'>,
    targetBrandId: Id<'Brand'>,
  ): Promise<void> {
    await this.deps.merges.addRun(context.market, run);
    await this.deps.outbox.append(context, [
      BrandMerged.record({
        aggregateId: run.id,
        aggregateVersion: run.version,
        occurredAt: run.mergedAt,
        payload: { mergeId: run.mergeId, sourceBrandId, targetBrandId },
      }),
    ]);
  }

  #newRun(
    mergeId: Id<'BrandMerge'>,
    accountId: Id<'Account'>,
    now: ReturnType<Clock['now']>,
    proposal: boolean,
  ): BrandMergeRun {
    return {
      id: this.deps.ids.next<'BrandMergeRun'>(),
      mergeId,
      mergedBy: accountId,
      mergedAt: now,
      undoUntil: now.add({ hours: 24 * BRAND_MERGE_UNDO_DAYS }),
      productsMoved: 0,
      productsLinked: 0,
      noticeState: proposal ? 'pending' : 'none',
      noticeDueAt: proposal ? now.add({ minutes: BRAND_MERGE_NOTICE_DELAY_MINUTES }) : null,
      undoneAt: null,
      undoneBy: null,
      productsBack: null,
      productsKept: null,
      version: 1,
    };
  }
}

function parseSources(raw: unknown): Result<Id<'Brand'>[], ValidationFailure> {
  if (raw === undefined || raw === null) return ok([]);
  if (!Array.isArray(raw)) return invalid('sourceBrandIds', 'type');
  if (raw.length > MAX_MERGE_SOURCES) return invalid('sourceBrandIds', 'too-many');
  const ids: Id<'Brand'>[] = [];
  for (const [index, item] of raw.entries()) {
    const parsed = brandIdOf(item, `sourceBrandIds.${index}`);
    if (!parsed.ok) return parsed;
    if (ids.includes(parsed.value)) return invalid(`sourceBrandIds.${index}`, 'duplicate');
    ids.push(parsed.value);
  }
  return ok(ids);
}

function parseAliases(raw: unknown): Result<string[], ValidationFailure> {
  if (raw === undefined || raw === null) return ok([]);
  if (!Array.isArray(raw)) return invalid('aliases', 'type');
  if (raw.length > MAX_MERGE_ALIASES) return invalid('aliases', 'too-many');
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const [index, item] of raw.entries()) {
    const path = `aliases.${index}`;
    if (typeof item !== 'string') return invalid(path, 'type');
    const alias = tidyBrandName(item);
    if (alias === '' || alias.length > BRAND_NAME_MAX) return invalid(path, 'length');
    if (brandNameKey(alias) === '') return invalid(path, 'no-letters');
    if (/[\p{C}\p{Zl}\p{Zp}]/u.test(alias)) return invalid(path, 'chars');
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  return ok(aliases);
}
