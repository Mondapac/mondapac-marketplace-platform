import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PricingValidationFailed } from '../../contracts/pricing.facade';
import type { SpecialInForce } from '../../contracts/pricing-specials.facade';
import {
  readSpecialsInForce,
  type SpecialsInForceDependencies,
  type SpecialsInForceInput,
} from './specials-in-force.use-case';

/**
 * `pricing.specials-in-force-system`: the same specials page for the system actor (search's
 * showcase health job; the `anonymous` rule never admits the system actor). Same read, same answer:
 * public prices only, never Cost. In-process only.
 */
export class SpecialsInForceSystemQuery extends UseCase<
  SpecialsInForceInput,
  readonly SpecialInForce[],
  PricingValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.specials-in-force-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SpecialsInForceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SpecialsInForceInput,
  ): Promise<Result<readonly SpecialInForce[], PricingValidationFailed>> {
    return readSpecialsInForce(this.deps, context, input);
  }
}
