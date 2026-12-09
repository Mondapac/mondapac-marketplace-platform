import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import { discardChangeSet, type ChangeSetFailure } from '../change-set-flow';

/**
 * `assistant.discard-seller-change-set`: the seller discards one of their own open change sets
 * (seller assistant phase 1). Rule: `assistant.seller-assistant.use`. Nothing else changes.
 */
export class DiscardSellerChangeSet extends UseCase<
  { readonly id: unknown },
  { readonly discarded: true },
  ChangeSetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.discard-seller-change-set',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly id: unknown }) {
    return discardChangeSet(this.deps, context, input.id);
  }
}
