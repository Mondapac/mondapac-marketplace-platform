import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { allActivityIds } from '../../domain/seller-business-activities';
import {
  sellerActorOf,
  type DraftAccessDenied,
  type SellersUnavailable,
} from '../draft/draft-support';
import type { SellerActivityRequestRepository } from '../ports/seller-activity-request.repository';

export interface RequestedBusinessActivitiesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityRequests: Pick<SellerActivityRequestRepository, 'find'>;
}

/**
 * The business activities the acting seller ASKED for at sign-up (ADR-0071 decision 2, point 6), the
 * main one first; empty before it chose. They are a wish, not an assignment: only drafting before
 * approval reads them, and nothing that submits or sells does. Rule `own-resources`: the seller is
 * `ActorContext.sellerId` and no input names one, so nobody can ask about another seller.
 */
export class RequestedBusinessActivitiesOwn extends UseCase<
  Record<string, never>,
  readonly Id<'BusinessActivity'>[],
  DraftAccessDenied | SellersUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.requested-business-activities-own',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RequestedBusinessActivitiesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], DraftAccessDenied | SellersUnavailable>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.activityRequests.find(market, owner.sellerId)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'sellers.unavailable' });
      return ok(read.value === null ? [] : allActivityIds(read.value));
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}
