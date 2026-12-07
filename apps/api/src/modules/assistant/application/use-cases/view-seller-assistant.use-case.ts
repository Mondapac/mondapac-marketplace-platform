import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  viewSellerAssistant,
  type SellerAssistantFailure,
  type SellerAssistantView,
} from '../seller-assistant-flow';

/**
 * `assistant.view-seller-assistant`: whether the seller panel offers the assistant to this seller
 * user now, and how many of the team's messages are left this month (seller assistant phase 0).
 * Rule: `assistant.seller-assistant.use`; a seller that is not approved is refused, as for the AI
 * description writer.
 */
export class ViewSellerAssistant extends UseCase<
  Record<string, never>,
  SellerAssistantView,
  SellerAssistantFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.view-seller-assistant',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSellerAssistant(this.deps, context);
  }
}
