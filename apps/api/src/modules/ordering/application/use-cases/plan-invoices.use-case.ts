import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { planInvoices, type InvoicingDependencies } from '../invoicing-flow';
import type { ReadFailure } from '../read-flow';

type Input = { readonly orderId: unknown };

/** Writes the invoice tasks of one paid order, while the Market's invoice switch is on (tax 3.1).
 * Rule `system`: only ordering's own subscription to a paid order calls it.
 */
export class PlanInvoices extends UseCase<Input, { readonly planned: number }, ReadFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.plan-invoices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return planInvoices(this.deps, context, input);
  }
}
