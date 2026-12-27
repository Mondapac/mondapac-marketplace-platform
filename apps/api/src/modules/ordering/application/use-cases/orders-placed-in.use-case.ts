import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_MANAGE } from '../../../tax';
import type { OrderingDependencies } from '../checkout-flow';
import { areSpans } from './seller-orders-placed-in.use-case';

interface Input {
  readonly spans?: unknown;
}

type Failure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * `ordering.orders-placed-in`: how many paid orders of the Market were placed in some spans of time,
 * for the admin who prepares a change of Mondapac's own tax registration (ADR-0073 decision 6.1). Rule
 * `permissions [tax.own-registration.manage]`, the key of that change. One number, nothing else; only
 * `OrderingPlacedOrdersModule` calls it.
 */
export class OrdersPlacedIn extends UseCase<Input, number, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.orders-placed-in',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input): Promise<Result<number, Failure>> {
    const spans = input?.spans;
    if (!areSpans(spans)) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<number, Failure>(
      context.market,
      async () => ok(await this.deps.orders.countOrdersPlacedIn(context.market, spans)),
      { readOnly: true },
    );
  }
}
