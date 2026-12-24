import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_MANAGE,
  SHIPPING_COURIER_INVOICE_VIEW,
} from '../../contracts/permissions';
import {
  decideInvoiceLines,
  type DecidedLines,
  type DecideLinesFailure,
  type DecideLinesInput,
} from '../courier-invoice-decision-flow';
import type { CourierInvoiceDependencies } from '../shipping-dependencies';

/**
 * `shipping.decide-courier-invoice-lines`: accept, dispute, set the kind of, undo or close lines of
 * a courier's invoice, chosen or by filter. Rule `permissions [shipping.courier-invoice.view,
 * shipping.courier-invoice.manage]`.
 * Audited; no step-up.
 */
export class DecideCourierInvoiceLines extends UseCase<
  DecideLinesInput,
  DecidedLines,
  DecideLinesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.decide-courier-invoice-lines',
    rule: {
      kind: 'permissions',
      allOf: [SHIPPING_COURIER_INVOICE_VIEW.key, SHIPPING_COURIER_INVOICE_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoiceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideLinesInput,
  ): Promise<Result<DecidedLines, DecideLinesFailure>> {
    return decideInvoiceLines(this.deps, context, input);
  }
}
