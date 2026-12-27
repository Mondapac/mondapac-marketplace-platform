import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  receiveMailEvent,
  type MailDeliveryDependencies,
  type MailEventFailure,
  type MailEventOutcome,
} from '../mail-delivery-flow';

/**
 * `notifications.receive-mail-event`: a bounce or a complaint Amazon SES reports through Amazon SNS.
 * Rule `anonymous`: the caller is Amazon, proven by the signature the use case checks first (the same
 * model as the carriers' webhooks). It stores a one-way mark of the address and nothing else.
 */
export class ReceiveMailEvent extends UseCase<
  { readonly body: Uint8Array },
  MailEventOutcome,
  MailEventFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.receive-mail-event',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly body: Uint8Array }) {
    return receiveMailEvent(this.deps, context, input);
  }
}
