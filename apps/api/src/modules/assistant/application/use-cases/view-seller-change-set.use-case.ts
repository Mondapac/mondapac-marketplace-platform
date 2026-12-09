import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import { viewChangeSet, type ChangeSetFailure, type ChangeSetView } from '../change-set-flow';

/**
 * `assistant.view-seller-change-set`: the seller panel reads one of the user's own change sets to
 * show its rows as unsaved suggestions (seller assistant phase 1). Rule:
 * `assistant.seller-assistant.use`; the plan, the Market's switch and the user's price, stock and
 * draft rights are checked as well, and only the rows the user may change now are returned.
 */
export class ViewSellerChangeSet extends UseCase<
  { readonly id: unknown },
  ChangeSetView,
  ChangeSetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.view-seller-change-set',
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
    return viewChangeSet(this.deps, context, input.id);
  }
}
