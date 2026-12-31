import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { DraftingEligibility } from '../../domain/drafting';
import { sellerActorOf, type DraftAccessDenied } from '../draft/draft-support';
import {
  draftingStandingOf,
  type DraftingEligibilityDependencies,
} from '../drafting/drafting-eligibility';

export type { DraftingEligibility };

/**
 * The drafting contract of the facade (ADR-0071 decision 2): whether the acting seller may prepare
 * its store before approval. Rule `own-resources`: the seller is `ActorContext.sellerId`, no input
 * names one, so nobody can ask about another seller. Not approved sellers may ask; that is what the
 * question is for. Any reason to refuse and any fault is `closed`, without the reason.
 */
export class DraftingEligibilityOwn extends UseCase<
  Record<string, never>,
  DraftingEligibility,
  DraftAccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.drafting-eligibility',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DraftingEligibilityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<DraftingEligibility, DraftAccessDenied>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const standing = await draftingStandingOf(this.deps, context, owner.sellerId);
    return ok(standing.ok ? standing.value : 'closed');
  }
}
