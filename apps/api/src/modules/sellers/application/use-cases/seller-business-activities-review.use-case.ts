import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  sellerBusinessActivitiesFor,
  type SellerBusinessActivitiesDependencies,
  type SellerBusinessActivitiesFailure,
  type SellerBusinessActivitiesMap,
} from './seller-business-activities.use-case';

export interface SellerBusinessActivitiesReviewInput {
  readonly sellerId: string;
}

/**
 * `sellerBusinessActivitiesForReview` (business activities v2, phase 5): the activities one seller
 * carries, for catalog's Offer review, where an admin approving a seller's first Offer ticks the
 * review checklist of those activities. Rule `anonymous`, like `allowedProductTypesOf`: the facade
 * is in-process only (never over HTTP) and catalog calls it only after its own permission check
 * (`catalog.product.approve`). One seller per call; the answer is the same as
 * `sellerBusinessActivities` (activity ids only, no seller data).
 */
export class SellerBusinessActivitiesReview extends UseCase<
  SellerBusinessActivitiesReviewInput,
  SellerBusinessActivitiesMap,
  SellerBusinessActivitiesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-business-activities-review',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerBusinessActivitiesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SellerBusinessActivitiesReviewInput,
  ): Promise<Result<SellerBusinessActivitiesMap, SellerBusinessActivitiesFailure>> {
    return sellerBusinessActivitiesFor(this.deps, context, [input?.sellerId]);
  }
}
