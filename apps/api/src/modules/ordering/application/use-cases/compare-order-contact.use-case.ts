import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AccountComparisonFailure,
  AccountComparisonRequest,
  ContactMatches,
} from '../../contracts';
import { compareOrderContact } from '../account-comparison-flow';
import type { OrderingDependencies } from '../checkout-flow';

/**
 * `ordering.compare-order-contact`: whether an order's delivery address and phone are those of another
 * account's paid orders (R16). Rule `system`. Only same, different or unknown is answered.
 */
export class CompareOrderContact extends UseCase<
  AccountComparisonRequest,
  ContactMatches,
  AccountComparisonFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.compare-order-contact',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AccountComparisonRequest) {
    return compareOrderContact(this.deps, context, input);
  }
}
