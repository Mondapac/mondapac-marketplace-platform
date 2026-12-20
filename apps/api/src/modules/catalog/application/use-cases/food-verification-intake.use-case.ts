import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { fingerprintFactsOf, hasNoFoodFacts } from '../../domain/diet-review';
import { verifiedByPublish } from '../../domain/food-verification';
import { foodFactsHashOf } from '../diet-review/facts-hash';
import type { DietReviewSourceReader, FoodVerificationRepository } from '../ports/diet-review';

export type FoodVerificationIntakeCode =
  | 'food-verification.product-gone'
  | 'food-verification.no-food-facts'
  | 'food-verification.unchanged'
  | 'food-verification.verified';

export type FoodVerificationIntakeFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'conflict.retry' };

export interface FoodVerificationIntakeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietSources: DietReviewSourceReader;
  readonly foodVerifications: FoodVerificationRepository;
  readonly clock: Clock;
}

const ATTEMPTS = 3;

/**
 * `catalog.food-verification-intake` (diet and allergen DA2 part 4): after a product revision is
 * published, changed food facts are verified by that publish (the seller signed the label statement
 * on submit) and the yearly confirmation starts over; the same facts keep their date. Rule
 * `system` (catalog's own subscriber of `catalog.product-revision-published.v1`); it reads the
 * CURRENT published revision, so a late or repeated delivery converges. Codes only in the log.
 */
export class FoodVerificationIntake extends UseCase<
  { readonly productId: unknown },
  { readonly code: FoodVerificationIntakeCode },
  FoodVerificationIntakeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.food-verification-intake',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('FoodVerificationIntake');

  constructor(
    gate: UseCaseGate,
    private readonly deps: FoodVerificationIntakeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly productId: unknown },
  ): Promise<Result<{ readonly code: FoodVerificationIntakeCode }, FoodVerificationIntakeFailure>> {
    const result = await this.#intake(context, input);
    this.#logger.log({
      msg: 'catalog.food-verification-intake',
      code: result.ok ? result.value.code : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #intake(
    context: CallContext,
    input: { readonly productId: unknown },
  ): Promise<Result<{ readonly code: FoodVerificationIntakeCode }, FoodVerificationIntakeFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const productId =
      typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (productId === null || !productId.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      try {
        return ok({ code: await this.#write(context, productId.value) });
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
      }
    }
    return err({ code: 'conflict.retry' });
  }

  async #write(
    context: CallContext,
    productId: Id<'Product'>,
  ): Promise<FoodVerificationIntakeCode> {
    const { market } = context;
    const { deps } = this;
    const written = await deps.unitOfWork.run<FoodVerificationIntakeCode, never>(
      market,
      async () => {
        const source = await deps.dietSources.published(market, productId);
        if (source === null) return ok('food-verification.product-gone' as const);
        const facts = fingerprintFactsOf(source.attributeValues);
        if (hasNoFoodFacts(facts)) return ok('food-verification.no-food-facts' as const);
        const stored = await deps.foodVerifications.find(market, productId);
        const next = verifiedByPublish(stored, {
          marketId: market.marketId,
          productId,
          factsHash: foodFactsHashOf(facts),
          now: deps.clock.now(),
        });
        if (next === null) return ok('food-verification.unchanged' as const);
        if (!(await deps.foodVerifications.save(market, next))) {
          throw new StaleAggregateError('food-verification', productId);
        }
        return ok('food-verification.verified' as const);
      },
    );
    if (!written.ok) throw new Error('catalog.food-verification-intake: the unit failed');
    return written.value;
  }
}
