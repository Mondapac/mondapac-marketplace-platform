import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandMergeUndoneAudit } from '../../domain/audit';
import { BrandMergeUndone } from '../../domain/events';
import type { BrandRefusal } from '../../domain/brand';
import { publishProposalReopened } from '../brands/brand-proposal-decision';
import { takenSpelling } from '../brands/brand-spellings';
import type { SimilarBrand } from './brand-create.use-case';
import { adminAccountOf, closedInput, viewOf, type BrandView } from '../brands/brand-views';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';

export interface BrandMergeUndoInput {
  readonly mergeId?: unknown;
}

export interface BrandMergeUndoOutput {
  readonly mergeId: string;
  /** Products of this Market that went back to the source (or to no brand, for linked ones). */
  readonly productsBack: number;
  /** Products left on the target: published again since with another text, or moved on. */
  readonly productsKept: number;
  /** Whether the source came back (this was the last Market that had not undone the merge). */
  readonly brandBack: boolean;
  readonly source: BrandView;
  readonly target: BrandView;
}

export type BrandMergeUndoFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand-merge.not-found' }
  | { readonly code: 'brand-merge.already-undone' }
  | { readonly code: 'brand-merge.undo-expired' }
  /** The target was merged into another brand since: that merge must be undone first. */
  | {
      readonly code: 'brand-merge.later-merge-first';
      readonly later: { readonly mergeId: string; readonly brandId: string };
    }
  /**
   * Another brand took the source's name since (an admin removed it from the target's spellings, or
   * the target was archived, which frees them), or one of its spellings after such an archive.
   */
  | {
      readonly code: 'brand.alias-taken';
      readonly alias: string;
      readonly brands: readonly SimilarBrand[];
    }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | BrandRefusal;

export interface BrandMergeUndoDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
}

const KEYS = ['mergeId'] as const;
const UNDO_TIMEOUT_MS = 30_000;

/**
 * `brand.merge-undo` (brands upgrade PR 2.1, design section 6): an admin undoes a brand merge in
 * the request's Market within 30 days. In one unit:
 * - this Market's products that the merge moved go back to the source, but only those that still
 *   point at the target with the brand text key they had at the merge (a product published again
 *   since with another text stays, and is counted as kept); products a proposal merge linked lose
 *   the brand again;
 * - this Market's run is marked undone; a held seller notice is cancelled;
 *   `catalog.brand-merge-undone.v1` tells the site's content to return to the source (PR 2.2);
 * - when no other Market's run is left open, the shared brands are put back: the source returns to
 *   its prior status (a proposal to draft, a live brand to active), its own spellings go back to it,
 *   the spelling made of its name leaves the target, and the Duplicates rows the merge resolved
 *   open again. A source that was archived before the merge stays archived, and only the spellings
 *   the merge gave the target leave it. The target's slug redirect ends with it, because the source no longer has
 *   `merged_into_id`.
 * Refused when the target was merged into another brand since (`brand-merge.later-merge-first`,
 * with that merge), when the 30 days ended, or when the source no longer stands on this merge.
 * Also refused while a third brand has the source's name (`brand.alias-taken`), so an Undo never
 * leaves two live brands with one name. When the target was archived since (not merged), its
 * set-aside spellings give back the source's own, unless another brand took one meanwhile (the same
 * refusal); its products had already lost the brand, so they stay without one and count as kept.
 * A proposal that goes back to draft after its seller was told of the merge publishes
 * `catalog.brand-proposal-reopened.v1` (brands upgrade PR 2.3).
 * An audit row on both brands. Rule: the key `catalog.brand.edit` and the admin population.
 */
export class BrandMergeUndo extends UseCase<
  BrandMergeUndoInput,
  BrandMergeUndoOutput,
  BrandMergeUndoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-merge-undo',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandMergeUndo');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandMergeUndoDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandMergeUndoInput,
  ): Promise<Result<BrandMergeUndoOutput, BrandMergeUndoFailure>> {
    const result = await this.#undo(context, input);
    this.#logger.log({
      msg: 'catalog.brand-merge-undo',
      code: result.ok ? 'undone' : result.error.code,
      ...(result.ok
        ? {
            productsBack: result.value.productsBack,
            productsKept: result.value.productsKept,
            brandBack: result.value.brandBack,
          }
        : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #undo(
    context: CallContext,
    input: BrandMergeUndoInput,
  ): Promise<Result<BrandMergeUndoOutput, BrandMergeUndoFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, KEYS);
    if (!body.ok) return err({ code: 'brand-merge.not-found' });
    const raw = body.value['mergeId'];
    const parsed = typeof raw === 'string' ? parseId<'BrandMerge'>(raw) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'brand-merge.not-found' });
    const mergeId = parsed.value;
    const { market } = context;
    const { brands, merges } = this.deps;

    try {
      return await this.deps.unitOfWork.run<BrandMergeUndoOutput, BrandMergeUndoFailure>(
        market,
        async () => {
          const merge = await merges.byId(market, mergeId);
          if (merge === null) return err({ code: 'brand-merge.not-found' } as const);
          if (merge.undoneAt !== null) return err({ code: 'brand-merge.already-undone' } as const);
          const run = await merges.runOf(market, mergeId);
          // A merge this Market never ran has nothing of this Market to undo.
          if (run === null) return err({ code: 'brand-merge.not-found' } as const);
          if (run.undoneAt !== null) return err({ code: 'brand-merge.already-undone' } as const);
          const now = this.deps.clock.now();
          if (now.epochMilliseconds > run.undoUntil.epochMilliseconds) {
            return err({ code: 'brand-merge.undo-expired' } as const);
          }
          const target = await brands.findById(market, merge.targetBrandId);
          const source = await brands.findById(market, merge.sourceBrandId);
          if (target === null || source === null) {
            return err({ code: 'brand-merge.not-found' } as const);
          }
          // The chain: A into B, then B into C. Undo B into C first, or A's products would go back
          // to a brand that is no longer where they were taken from.
          if (target.state.status === 'archived' && target.state.mergedIntoId !== null) {
            const later = await merges.openMergeOf(market, target.state.id);
            if (later !== null) {
              return err({
                code: 'brand-merge.later-merge-first',
                later: { mergeId: later.id, brandId: later.targetBrandId },
              } as const);
            }
          }

          const moved = await merges.returnProducts(market, {
            runId: run.id,
            source: merge.sourceBrandId,
            target: merge.targetBrandId,
          });
          await merges.saveRun(
            market,
            {
              ...run,
              undoneAt: now,
              undoneBy: accountId,
              productsBack: moved.back,
              productsKept: moved.kept,
              noticeState: run.noticeState === 'pending' ? 'cancelled' : run.noticeState,
              version: run.version + 1,
            },
            run.version,
          );
          await this.deps.outbox.append(context, [
            BrandMergeUndone.record({
              aggregateId: run.id,
              aggregateVersion: run.version + 1,
              occurredAt: now,
              payload: {
                mergeId,
                sourceBrandId: merge.sourceBrandId,
                targetBrandId: merge.targetBrandId,
              },
            }),
          ]);

          const openRuns = Math.max(0, merge.openRuns - 1);
          const last = openRuns === 0;
          let sourceAfter = source.state;
          if (last) {
            const back = source.undoMerge({
              targetId: merge.targetBrandId,
              priorStatus: merge.sourcePriorStatus,
              now,
            });
            if (!back.ok) return err(back.error);
            const freed = target.state.status === 'archived';
            // An archived source holds no name or spelling, so nothing can be taken from it.
            const wasArchived = merge.sourcePriorStatus === 'archived';
            const taken = wasArchived
              ? null
              : await takenSpelling(
                  brands,
                  market,
                  back.value.state,
                  freed ? merge.sourceAliases : [],
                  merge.targetBrandId,
                );
            if (taken !== null) return err(taken);
            await brands.save(market, back.value);
            sourceAfter = back.value.state;
            if (wasArchived) {
              // It kept its set-aside spellings: only the target's copies go.
              await brands.removeAliases(market, merge.targetBrandId, merge.sourceAliases);
              await brands.dropAsideAliases(market, merge.targetBrandId, merge.sourceAliases);
            } else {
              await merges.returnAliases(market, {
                from: merge.targetBrandId,
                to: merge.sourceBrandId,
                aliases: merge.sourceAliases,
              });
            }
            if (merge.nameAlias !== null) {
              await brands.removeAliases(market, merge.targetBrandId, [merge.nameAlias]);
            }
            if (freed) {
              if (!wasArchived) {
                const { taken } = await brands.takeAsideAliases(market, {
                  from: merge.targetBrandId,
                  to: merge.sourceBrandId,
                  only: merge.sourceAliases,
                });
                if (taken > 0) return err({ code: 'conflict.retry' } as const);
              }
              if (merge.nameAlias !== null) {
                await brands.dropAsideAliases(market, merge.targetBrandId, [merge.nameAlias]);
              }
            }
            if (run.noticeState === 'sent') {
              await publishProposalReopened(this.deps.outbox, context, sourceAfter);
            }
            await merges.reopenCandidates(market, merge.resolvedCandidates);
          }
          await merges.saveMerge(
            market,
            {
              ...merge,
              openRuns,
              undoneAt: last ? now : null,
              undoneBy: last ? accountId : null,
              version: merge.version + 1,
            },
            merge.version,
          );

          for (const [brandId, side] of [
            [merge.targetBrandId, 'target'],
            [merge.sourceBrandId, 'source'],
          ] as const) {
            await this.deps.audit.record(
              context,
              BrandMergeUndoneAudit.entry(brandId, {
                after: {
                  side,
                  productsBack: moved.back,
                  productsKept: moved.kept,
                  brandBack: last,
                },
              }),
            );
          }
          return ok({
            mergeId,
            productsBack: moved.back,
            productsKept: moved.kept,
            brandBack: last,
            source: viewOf(sourceAfter),
            target: viewOf(target.state),
          });
        },
        { timeoutMs: UNDO_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
