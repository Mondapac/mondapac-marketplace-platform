import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  sendSellerMessage,
  type SellerAssistantFailure,
  type SellerAssistantReply,
  type SellerMessageInput,
} from '../seller-assistant-flow';

/**
 * `assistant.send-seller-message`: a seller user's message to the seller assistant and its checked
 * answer (seller assistant phase 0). Rule: `assistant.seller-assistant.use`; the seller and the
 * Market come from the session, a conversation answers only its own user of its own seller, and
 * the plan, the Market's switch and the quotas are checked on every message.
 */
export class SendSellerMessage extends UseCase<
  SellerMessageInput,
  SellerAssistantReply,
  SellerAssistantFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.send-seller-message',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerMessageInput) {
    return sendSellerMessage(this.deps, context, input);
  }
}
