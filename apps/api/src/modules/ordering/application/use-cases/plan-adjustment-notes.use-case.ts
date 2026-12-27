import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { planAdjustmentNotes } from '../adjustment-note-flow';
import type { FulfilmentFailure } from '../fulfilment-flow';
import type { InvoicingDependencies } from '../invoicing-flow';

type Input = { readonly sellerOrderId: unknown };

/** Writes the note tasks of the refunds of one invoiced seller order (tax 3.2). Rule `system`: only
 * ordering's own subscription to a succeeded refund calls it.
 */
export class PlanAdjustmentNotes extends UseCase<
  Input,
  { readonly planned: number },
  FulfilmentFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.plan-adjustment-notes',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return planAdjustmentNotes(this.deps, context, input);
  }
}
