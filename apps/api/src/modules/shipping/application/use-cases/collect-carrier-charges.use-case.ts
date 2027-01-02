import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  collectCarrierCharges,
  type CollectFailure,
  type CollectSummary,
} from '../carrier-charge-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * `shipping.collect-carrier-charges`: reads what the fleets that tell their charges line by line
 * (Mondapac Drive) charged, for the lines no webhook brought. Rule `system`, run by the worker's job
 * once per hosted Market. Not exposed over HTTP.
 */
export class CollectCarrierCharges extends UseCase<
  Record<string, never>,
  CollectSummary,
  CollectFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.collect-carrier-charges',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return collectCarrierCharges(this.deps, context);
  }
}
