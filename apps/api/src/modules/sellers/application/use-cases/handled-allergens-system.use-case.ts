import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  handledAllergensFor,
  type HandledAllergensDependencies,
  type HandledAllergensFailure,
  type HandledAllergensInput,
} from './handled-allergens.use-case';

/** `handledAllergensOf` for event handlers and jobs: rule `system`, the same answer. */
export class HandledAllergensSystem extends UseCase<
  HandledAllergensInput,
  ReadonlyMap<Id<'Seller'>, readonly string[]>,
  HandledAllergensFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.handled-allergens-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: HandledAllergensDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: HandledAllergensInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, readonly string[]>, HandledAllergensFailure>> {
    return handledAllergensFor(this.deps, context, input.sellerIds);
  }
}
