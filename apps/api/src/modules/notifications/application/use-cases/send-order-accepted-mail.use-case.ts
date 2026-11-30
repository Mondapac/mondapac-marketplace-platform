import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  sendOrderAccepted,
  type AcceptedMailInput,
  type OrderMailDependencies,
  type OrderMailFailure,
  type OrderMailOutput,
} from '../order-mail-flow';

/**
 * The customer's "A seller accepted your order" mail, from the subscription
 * `notifications.order-accepted-mail` on `ordering.seller-order-accepted.v1`. Rule `system`. The
 * order is read from ordering and the address from identity at send time; a part accepted at
 * payment is skipped (the order confirmation says so). A failure throws, so the outbox retries
 * the delivery; it never reaches the acceptance, which committed before.
 */
export class SendOrderAcceptedMail extends UseCase<
  AcceptedMailInput,
  OrderMailOutput,
  OrderMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-order-accepted-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderMailDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AcceptedMailInput,
  ): Promise<Result<OrderMailOutput, OrderMailFailure>> {
    return sendOrderAccepted(this.deps, context, input);
  }
}
