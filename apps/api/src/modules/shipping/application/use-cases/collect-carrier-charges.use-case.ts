import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  collectCarrierCharges,
  type CollectFailure,
  type CollectSummary,
} from '../carrier-charge-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

export interface CollectCarrierChargesInput {
  /** Read the last days again instead of going on from the noted place. */
  readonly recheck: boolean;
}

/**
 * `shipping.collect-carrier-charges`: reads what the fleets that tell their charges line by line
 * (Mondapac Drive) charged, for the lines no webhook brought. Rule `system`, run by the worker's two
 * jobs once per hosted Market. Not exposed over HTTP.
 */
export class CollectCarrierCharges extends UseCase<
  CollectCarrierChargesInput,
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

  protected handle(context: CallContext, input: CollectCarrierChargesInput) {
    return collectCarrierCharges(this.deps, context, input);
  }
}
