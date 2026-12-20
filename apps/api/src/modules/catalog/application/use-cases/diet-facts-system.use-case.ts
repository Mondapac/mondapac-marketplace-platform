import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferDietFactsMap } from '../../contracts/catalog.facade';
import {
  readDietFacts,
  type DietFactsDependencies,
  type DietFactsFailure,
  type DietFactsInput,
} from '../diet-facts/diet-facts-read';

/** `dietFacts` for event handlers and jobs (the search index): rule `system`, the same answer. */
export class DietFactsSystemQuery extends UseCase<
  DietFactsInput,
  OfferDietFactsMap,
  DietFactsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.diet-facts-system',
    rule: { kind: 'system' },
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
