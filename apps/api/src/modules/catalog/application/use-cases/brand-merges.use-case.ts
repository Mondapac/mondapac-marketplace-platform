import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandState, BrandStatus } from '../../domain/brand';
import { brandIdOf } from '../brands/brand-views';
import type { BrandMergeRecord, BrandMergeRun, BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';

/** The merges a brand page lists, newest first. */
export const BRAND_MERGES_LIMIT = 20;
/** The open merges whose "can come back" count is worked out per read. */
const RETURNABLE_LIMIT = 5;

export interface BrandMergeBrandRef {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: string;
}

/** One merge of the brand, as its Status and History cards show it. */
export interface BrandMergeItem {
  readonly mergeId: string;
  /** Whether the brand of the page was merged away (`source`) or took the products (`target`). */
  readonly role: 'source' | 'target';
  readonly source: BrandMergeBrandRef;
  readonly target: BrandMergeBrandRef;
  /** What the source was before the merge, and is again after its Undo. */
  readonly sourcePriorStatus: BrandStatus;
  readonly mergedAt: string;
  /** Who merged (in this Market when it ran here, else the first Market). */
  readonly mergedBy: { readonly kind: 'member'; readonly displayName: string | null };
  /** When the last Market undid it (the source came back); null while it stands. */
  readonly undoneAt: string | null;
  /** This Market's part; null when the merge never ran in this Market. */
  readonly here: {
    readonly mergedAt: string;
    readonly undoUntil: string;
    readonly productsMoved: number;
    readonly productsLinked: number;
    readonly undoneAt: string | null;
    readonly productsBack: number | null;
    readonly productsKept: number | null;
    /** For an open run: how many moved products would go back now, of how many. */
    readonly returnable: { readonly back: number; readonly total: number } | null;
  } | null;
  /** Whether Undo is offered now in this Market. */
  readonly canUndo: boolean;
  /** The later merge of the target that must be undone first, when there is one. */
  readonly undoBlockedBy: { readonly mergeId: string; readonly brandId: string } | null;
}

export interface BrandMergesOutput {
  readonly items: readonly BrandMergeItem[];
}

export type BrandMergesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' };

export interface BrandMergesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
  readonly actors: ChangeActorSource;
}

const refOf = (state: BrandState): BrandMergeBrandRef => ({
  id: state.id,
  name: state.name,
  slug: state.slug,
  status: state.status,
});

/**
 * `brand.merges` (brands upgrade PR 2.1): the merges a brand took part in, as source or target,
 * newest first (at most {@link BRAND_MERGES_LIMIT}), with this Market's run, whether Undo is
 * offered now and why not (a later merge of the target), and for open runs how many products would
 * go back. The admin page's Status card ("Undo merge until ...", "9 of 11 products can come back")
 * and the History rows read it. Read-only. Who merged is named through identity's change-actors
 * rule. Rule: the key `catalog.brand.read` and the admin population.
 */
export class BrandMerges extends UseCase<
  { readonly brandId?: unknown },
  BrandMergesOutput,
  BrandMergesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-merges',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandMerges');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandMergesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly brandId?: unknown },
  ): Promise<Result<BrandMergesOutput, BrandMergesFailure>> {
    const result = await this.#read(context, input ?? {});
    this.#logger.log({
      msg: 'catalog.brand-merges',
      code: result.ok ? 'read' : result.error.code,
      rows: result.ok ? result.value.items.length : 0,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: { readonly brandId?: unknown },
  ): Promise<Result<BrandMergesOutput, BrandMergesFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = brandIdOf(input.brandId, 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const { market } = context;
    const { brands, merges } = this.deps;
    const now = this.deps.clock.now();

    interface Row {
      readonly merge: BrandMergeRecord;
      readonly run: BrandMergeRun | null;
      readonly source: BrandState;
      readonly target: BrandState;
      readonly blockedBy: { readonly mergeId: string; readonly brandId: string } | null;
      readonly returnable: { readonly back: number; readonly total: number } | null;
    }
    const read = await this.deps.unitOfWork.run<readonly Row[], BrandMergesFailure>(
      market,
      async () => {
        const brand = await brands.findById(market, id.value);
        if (brand === null) return err({ code: 'brand.not-found' } as const);
        const records = await merges.ofBrand(market, id.value, BRAND_MERGES_LIMIT);
        const runs = new Map(
          (
            await merges.runsOf(
              market,
              records.map((merge) => merge.id),
            )
          ).map((run) => [run.mergeId as string, run]),
        );
        const states = new Map<string, BrandState>([[brand.state.id, brand.state]]);
        const stateOf = async (brandId: Id<'Brand'>): Promise<BrandState | null> => {
          const known = states.get(brandId);
          if (known !== undefined) return known;
          const found = await brands.findById(market, brandId);
          if (found !== null) states.set(brandId, found.state);
          return found?.state ?? null;
        };
        const rows: Row[] = [];
        let counted = 0;
        for (const merge of records) {
          const source = await stateOf(merge.sourceBrandId);
          const target = await stateOf(merge.targetBrandId);
          if (source === null || target === null) continue;
          const run = runs.get(merge.id) ?? null;
          let blockedBy: Row['blockedBy'] = null;
          let returnable: Row['returnable'] = null;
          const open = merge.undoneAt === null && run !== null && run.undoneAt === null;
          if (open && target.status === 'archived' && target.mergedIntoId !== null) {
            const later = await merges.openMergeOf(market, target.id);
            if (later !== null) blockedBy = { mergeId: later.id, brandId: later.targetBrandId };
          }
          if (open && counted < RETURNABLE_LIMIT) {
            counted += 1;
            returnable = await merges.returnable(market, {
              runId: run.id,
              target: merge.targetBrandId,
            });
          }
          rows.push({ merge, run, source, target, blockedBy, returnable });
        }
        return ok(rows);
      },
      { readOnly: true },
    );
    if (!read.ok) return read;

    const accountIds = [
      ...new Set(read.value.map((row) => (row.run ?? row.merge).mergedBy as string)),
    ];
    let labels: ReadonlyMap<string, { readonly displayName: string | null }>;
    try {
      labels =
        accountIds.length === 0 ? new Map() : await this.deps.actors.labelsOf(context, accountIds);
    } catch {
      return err({ code: 'access.unavailable' });
    }

    const items = read.value.map(({ merge, run, source, target, blockedBy, returnable }) => {
      const open = merge.undoneAt === null && run !== null && run.undoneAt === null;
      const inTime = run !== null && now.epochMilliseconds <= run.undoUntil.epochMilliseconds;
      const mergedBy = (run ?? merge).mergedBy;
      return {
        mergeId: merge.id,
        role: merge.sourceBrandId === id.value ? 'source' : 'target',
        source: refOf(source),
        target: refOf(target),
        sourcePriorStatus: merge.sourcePriorStatus,
        mergedAt: merge.mergedAt.toString(),
        mergedBy: { kind: 'member', displayName: labels.get(mergedBy)?.displayName ?? null },
        undoneAt: merge.undoneAt?.toString() ?? null,
        here:
          run === null
            ? null
            : {
                mergedAt: run.mergedAt.toString(),
                undoUntil: run.undoUntil.toString(),
                productsMoved: run.productsMoved,
                productsLinked: run.productsLinked,
                undoneAt: run.undoneAt?.toString() ?? null,
                productsBack: run.productsBack,
                productsKept: run.productsKept,
                returnable,
              },
        canUndo: open && inTime && blockedBy === null,
        undoBlockedBy: blockedBy,
      } satisfies BrandMergeItem;
    });
    return ok({ items });
  }
}
