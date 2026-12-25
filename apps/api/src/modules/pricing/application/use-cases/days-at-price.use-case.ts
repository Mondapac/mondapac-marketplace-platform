import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readDaysAtPrice,
  type DaysAtPriceDependencies,
  type DaysAtPriceFailure,
  type DaysAtPriceInput,
} from '../prices/read-days-at-price';

export type { DaysAtPriceInput } from '../prices/read-days-at-price';

/**
 * `daysAtPrice` for request actors (the was-price check of cards and pages): rule `anonymous`, as
 * for effective prices: the answer is about prices buyers already saw.
 */
export class DaysAtPriceQuery extends UseCase<
  DaysAtPriceInput,
  readonly (number | null)[],
  DaysAtPriceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.days-at-price',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DaysAtPriceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DaysAtPriceInput) {
    return readDaysAtPrice(this.deps, context, input);
  }
}
