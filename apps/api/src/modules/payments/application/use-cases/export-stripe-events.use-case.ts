import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PAYMENTS_STRIPE_EVENT_VIEW } from '../../contracts/permissions';
import {
  exportStripeEvents,
  type AdminStripeEventDependencies,
  type StripeEventExportInput,
  type StripeEventExportFailure,
} from '../admin-stripe-event-flow';

/**
 * `payments.export-stripe-events` (accounting 1.5): the list of Stripe events as a CSV or XLSX file.
 * Rule: the key `payments.stripe-event.view`, platform admins only.
 */
export class ExportStripeEvents extends UseCase<
  StripeEventExportInput,
  ExportFile,
  StripeEventExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.export-stripe-events',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminStripeEventDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: StripeEventExportInput) {
    return exportStripeEvents(this.deps, context, input);
  }
}
