import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  operatingZonesFor,
  type OperatingZonesDependencies,
  type OperatingZonesFailure,
  type OperatingZonesInput,
} from './operating-zones.use-case';

/**
 * `operatingZones` for jobs and event handlers (seller accept flow: ordering's payment confirmation
 * counts a Scheduled or Pickup order's acceptance deadline in the seller's zone under the system
 * actor): rule `system`, the same answer.
 */
export class OperatingZonesSystem extends UseCase<
  OperatingZonesInput,
  ReadonlyMap<Id<'Seller'>, string>,
  OperatingZonesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.operating-zones-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OperatingZonesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: OperatingZonesInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, string>, OperatingZonesFailure>> {
    return operatingZonesFor(this.deps, context, input);
  }
}
