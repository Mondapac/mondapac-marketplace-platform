import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferDietFactsMap } from '../../contracts/catalog.facade';
import {
  readDietFacts,
  type DietFactsDependencies,
  type DietFactsFailure,
  type DietFactsInput,
} from '../diet-facts/diet-facts-read';

/** `dietFacts` for request actors (search and assistant calls under the buyer): rule `anonymous`; its pair is the `system` case. */
export class DietFactsQuery extends UseCase<DietFactsInput, OfferDietFactsMap, DietFactsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.diet-facts',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DietFactsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DietFactsInput,
  ): Promise<Result<OfferDietFactsMap, DietFactsFailure>> {
    return readDietFacts(this.deps, context, input);
  }
}
