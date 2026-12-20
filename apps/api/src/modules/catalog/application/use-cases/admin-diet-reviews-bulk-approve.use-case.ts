import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { isActingAsSession } from '../acting-as';
import {
  parseBulkItems,
  runBulkDecide,
  type BulkDecideCounts,
  type BulkDecideFailure,
  type BulkDecideResult,
} from '../lists/bulk-decide';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { DietReviewRepository, DietReviewSourceReader } from '../ports/diet-review';
import type { AdminDietReviewApprove } from './admin-diet-review-approve.use-case';

export interface AdminDietReviewsBulkApproveOutput {
  readonly counts: BulkDecideCounts;
  readonly results: readonly BulkDecideResult[];
}

export type AdminDietReviewsBulkApproveFailure =
  { readonly code: 'access.denied' } | BulkDecideFailure;

export interface AdminDietReviewsBulkApproveDependencies {
  readonly dietReviewApprove: AdminDietReviewApprove;
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly policy: CatalogMarketPolicy;
}

/** Refusals of one row that mean "not decidable now" beyond the shared kit's: skipped, not failed. */
const SKIPPED = new Set(['diet-review.own-submission']);

/**
 * `catalog.admin-diet-reviews-bulk-approve` (diet and allergen DA3): an admin approves up to 50 open
 * rows of the Diet review list at once. Rule: `catalog.product.approve` and the admin population;
 * refused whole in any Login-as-Seller session (`access.denied`). Body `{ items: [{ id, version }] }`
 * (closed; 1 to 50, no id twice). Each row runs the single approve use case (so the shared
 * `decideDietReview`: its gate, the open and version checks, the own-revision refusal and the
 * audit row) in its own unit, one after the other; one row's refusal never stops the others. A row
 * that is not decidable now (`diet-review.not-open`, `diet-review.not-found`, `conflict.stale`,
 * `diet-review.own-submission`) is `skipped` with its code, an unexpected error `failed`. No note
 * and no bulk reject: a rejection names its reason per row. Results carry the product name (the
 * Market's default locale) for the result list.
 */
export class AdminDietReviewsBulkApprove extends UseCase<
  { readonly items: unknown },
  AdminDietReviewsBulkApproveOutput,
  AdminDietReviewsBulkApproveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-reviews-bulk-approve',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  readonly #logger = new Logger('AdminDietReviewsBulkApprove');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDietReviewsBulkApproveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly items: unknown },
  ): Promise<Result<AdminDietReviewsBulkApproveOutput, AdminDietReviewsBulkApproveFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    // Never from a Login-as-Seller session: refused whole, before any row.
    if (isActingAsSession(actor)) return err({ code: 'access.denied' });
    const items = parseBulkItems(input?.items);
    if (!items.ok) return items;
    const done = await runBulkDecide(items.value, (item) =>
      this.deps.dietReviewApprove.execute(context, { id: item.id, version: item.version }),
    );
    const names = await this.#names(
      context,
      items.value.map((item) => item.id),
    );
    const results = done.results.map((result): BulkDecideResult => {
      const skipped =
        result.outcome === 'failed' && result.reason !== undefined && SKIPPED.has(result.reason);
      return {
        ...result,
        ...(skipped ? { outcome: 'skipped' as const } : {}),
        name: names.get(result.id.toLowerCase()) ?? null,
      };
    });
    const counts: BulkDecideCounts = {
      done: results.filter((r) => r.outcome === 'done').length,
      skipped: results.filter((r) => r.outcome === 'skipped').length,
      failed: results.filter((r) => r.outcome === 'failed').length,
    };
    this.#logger.log({
      msg: 'catalog.admin-diet-reviews-bulk-approve',
      done: counts.done,
      skipped: counts.skipped,
      failed: counts.failed,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ counts, results });
  }

  /** The product name of each row (best effort: a failed read leaves the names out). */
  async #names(context: CallContext, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const { market } = context;
    const { deps } = this;
    try {
      const locale = deps.policy.locales(market).default;
      const read = await deps.unitOfWork.run(
        market,
        async () => {
          const reviews = await deps.dietReviews.findManyByIds(market, [
            ...new Set(ids.map((id) => id.toLowerCase())),
          ] as Id<'DietReview'>[]);
          const facts = await deps.dietSources.rowFacts(
            market,
            reviews.map((review) => ({
              productId: review.state.productId,
              revisionId: review.state.revisionId,
            })),
            locale,
          );
          const names = new Map<string, string>();
          for (const review of reviews) {
            const name = facts.get(review.state.revisionId)?.name;
            if (typeof name === 'string') names.set(review.state.id.toLowerCase(), name);
          }
          return ok(names);
        },
        { readOnly: true },
      );
      return read.ok ? read.value : new Map();
    } catch {
      return new Map();
    }
  }
}
