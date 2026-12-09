import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  sendSupportMessage,
  type SupportMessageDependencies,
  type SupportMessageFailure,
  type SupportMessageSent,
} from '../support-message-flow';

/**
 * `notifications.send-support-message`: a shopper sends the storefront contact form (footer pages
 * phase 2). Anonymous; the route is rate-limited per origin like the other anonymous mail routes.
 */
export class SendSupportMessage extends UseCase<
  unknown,
  SupportMessageSent,
  SupportMessageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-support-message',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SupportMessageDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<SupportMessageSent, SupportMessageFailure>> {
    return sendSupportMessage(this.deps, context, input);
  }
}
