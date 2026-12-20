import { Logger } from '@nestjs/common';
import { ALLERGEN_CODES, err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  DietReview,
  dietReviewReasonsOf,
  fingerprintFactsOf,
  hasNoFoodFacts,
} from '../../domain/diet-review';
import { checkFoodFacts } from '../../domain/food-facts';
import { foodFactsHashOf } from '../diet-review/facts-hash';
import type {
  DietReviewRepository,
  DietReviewSampler,
  DietReviewSourceReader,
} from '../ports/diet-review';

export interface DietReviewIntakeInput {
  readonly productId: unknown;
}

/** What the intake did, as a log code. */
export type DietReviewIntakeCode =
  | 'diet-review.product-gone'
  | 'diet-review.no-food-facts'
  | 'diet-review.unchanged'
  | 'diet-review.not-needed'
  | 'diet-review.already-decided'
  | 'diet-review.opened';

export interface DietReviewIntakeOutput {
  readonly code: DietReviewIntakeCode;
  /** An open row of older facts was closed as superseded. */
  readonly superseded: boolean;
}

export type DietReviewIntakeFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'conflict.retry' };

export interface DietReviewIntakeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly dietSampler: DietReviewSampler;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const ATTEMPTS = 3;

/**
 * `catalog.diet-review-intake` (diet and allergen DA2): after a product revision is published,
 * the product's current food facts meet the Diet review queue. Rule `system` (catalog's own
 * subscriber of `catalog.product-revision-published.v1`); the Market is the delivery's. It reads
 * the CURRENT published revision, so a late or repeated delivery does the right thing. In one unit:
 * - an open row of other facts is superseded (newer facts replace it); when a buyer had reported
 *   it, the new facts open a row with `buyer-report` too (a seller's edit does not clear a report),
 *   except when an admin already decided the new facts: that decision stands (as below);
 * - facts that need no review (no legal claim, no complete statement, the energy reads, not drawn
 *   by the keyed 5% sample) open nothing: their permissive facts show at once;
 * - facts an admin already decided (approved or rejected, same fingerprint) open nothing;
 * - otherwise one open row with the reasons.
 * Idempotent: the same facts with an open row change nothing. A lost race asks again (at most 3).
 * Codes only in the log: never a value or an ingredient.
 */
export class DietReviewIntake extends UseCase<
  DietReviewIntakeInput,
  DietReviewIntakeOutput,
  DietReviewIntakeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.diet-review-intake',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('DietReviewIntake');

  constructor(
    gate: UseCaseGate,
    private readonly deps: DietReviewIntakeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DietReviewIntakeInput,
  ): Promise<Result<DietReviewIntakeOutput, DietReviewIntakeFailure>> {
    const result = await this.#intake(context, input);
    this.#logger.log({
      msg: 'catalog.diet-review-intake',
      code: result.ok ? result.value.code : result.error.code,
      superseded: result.ok ? result.value.superseded : false,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #intake(
    context: CallContext,
    input: DietReviewIntakeInput,
  ): Promise<Result<DietReviewIntakeOutput, DietReviewIntakeFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const productId =
      typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (productId === null || !productId.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      try {
        return await this.#write(context, productId.value);
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
      }
    }
    return err({ code: 'conflict.retry' });
  }

  async #write(
    context: CallContext,
    productId: Id<'Product'>,
  ): Promise<Result<DietReviewIntakeOutput, DietReviewIntakeFailure>> {
    const { market } = context;
    const { deps } = this;
    const written = await deps.unitOfWork.run<DietReviewIntakeOutput, never>(market, async () => {
      const source = await deps.dietSources.published(market, productId);
      const open = await deps.dietReviews.findOpenByProduct(market, productId);
      const now = deps.clock.now();
      const facts = source === null ? null : fingerprintFactsOf(source.attributeValues);
      const hash = facts === null || hasNoFoodFacts(facts) ? null : foodFactsHashOf(facts);
      if (open !== null && open.state.factsHash === hash) {
        return ok({ code: 'diet-review.unchanged', superseded: false } as const);
      }
      let superseded = false;
      // A buyer's report stays with the product (DA2 part 4): changed facts do not clear it.
      const reported = open !== null && open.state.reasons.includes('buyer-report');
      if (open !== null) {
        const closed = open.supersede(now);
        if (!closed.ok || !(await deps.dietReviews.save(market, open))) {
          throw new StaleAggregateError('diet-review', open.state.id);
        }
        superseded = true;
      }
      if (source === null) return ok({ code: 'diet-review.product-gone', superseded } as const);
      if (facts === null || hash === null) {
        return ok({ code: 'diet-review.no-food-facts', superseded } as const);
      }
      // The warnings do not depend on the Market's allergen list: the whole list is passed.
      const { warnings } = checkFoodFacts(facts, ALLERGEN_CODES);
      const ruled = dietReviewReasonsOf({
        facts,
        warnings,
        sampleBucket: deps.dietSampler.bucketOf(market, productId, hash),
      });
      const reasons = reported
        ? (['buyer-report', ...ruled.filter((one) => one !== 'sample')] as const)
        : ruled;
      if (reasons.length === 0) return ok({ code: 'diet-review.not-needed', superseded } as const);
      if ((await deps.dietReviews.latestDecision(market, productId, hash)) !== null) {
        return ok({ code: 'diet-review.already-decided', superseded } as const);
      }
      const opened = DietReview.open({
        id: deps.ids.next<'DietReview'>(),
        marketId: market.marketId,
        productId,
        ownerSellerId: source.ownerSellerId,
        revisionId: source.revisionId,
        factsHash: hash,
        reasons,
        now,
      });
      if (!opened.ok) throw new Error(`diet-review intake: ${opened.error.code}`);
      await deps.dietReviews.insert(market, opened.value);
      return ok({ code: 'diet-review.opened', superseded } as const);
    });
    if (!written.ok) throw new Error('catalog.diet-review-intake: the unit failed');
    return ok(written.value);
  }
}
