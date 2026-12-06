import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SummaryFailure } from '../failures';
import { viewCardRatings } from '../read-flow';
import type { CardRating } from '../views';
export type { CardRating };
import type { ReviewsDependencies } from '../reviews-dependencies';

/** `reviews.view-card-ratings`: the stars of the products on one page of cards (anonymous). */
export class ViewCardRatings extends UseCase<
  { readonly ids?: unknown },
  readonly CardRating[],
  SummaryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.view-card-ratings',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly ids?: unknown }) {
    return viewCardRatings(this.deps, context, input);
  }
}
