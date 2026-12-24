import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import {
  exportDeliveries,
  type DeliveryExportDependencies,
  type DeliveryExportFailure,
} from '../delivery-list-export';

// What the controller needs besides the use case.
export { DELIVERY_EXPORT_COLUMNS } from '../delivery-list-export';
export type { DeliveryExportFailure };

/**
 * `reporting.export-deliveries` (delivery cost report, PR 2.3): the Deliveries list as a file, with
 * the list's own keys and rules. Audited (format, row count, whether the
 * buyer column was in it; never a value), because one file can hold 10,000 buyers' emails.
 */
export class ExportDeliveries extends UseCase<
  Readonly<Record<string, unknown>>,
  ExportFile,
  DeliveryExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-deliveries',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Readonly<Record<string, unknown>>,
  ): Promise<Result<ExportFile, DeliveryExportFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    return exportDeliveries(this.deps, context, input ?? {});
  }
}
