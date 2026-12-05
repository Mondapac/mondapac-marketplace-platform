import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  receiveFakeTestWebhook,
  type FleetWebhookOutcome,
  type ReceiveFakeTestWebhookFailure,
  type ReceiveFakeTestWebhookInput,
} from '../fleet-webhook-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * `shipping.receive-fake-test-webhook`: the test fleet's delivery status webhook, which end-to-end
 * tests call to move a test booking as a real fleet would. Rule `anonymous`: the caller proves
 * itself with the HMAC signature the use case checks first (the Uber Direct model). Answers 404
 * in production: the test fleet is not registered there and its secret is refused.
 */
export class ReceiveFakeTestWebhook extends UseCase<
  ReceiveFakeTestWebhookInput,
  FleetWebhookOutcome,
  ReceiveFakeTestWebhookFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.receive-fake-test-webhook',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReceiveFakeTestWebhookInput) {
    return receiveFakeTestWebhook(this.deps, context, input);
  }
}
