import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { SELLERS_BUSINESS_ACTIVITY_VIEW } from '../../contracts/permissions';
import {
  exportQueue,
  type QueueExportDependencies,
  type QueueExportFailure,
} from '../activity-change-requests/change-request-bulk-export';
export { REQUEST_EXPORT_COLUMNS } from '../activity-change-requests/change-request-bulk-export';

/**
 * `sellers.activity-requests-export` (business activities v2 phase 3; ADR-0040 decision 4). The Requests queue as a CSV or XLSX file, the chosen rows or all matching. Rule `permissions
 * [sellers.business-activity.view]`, admin population only; the download is audited.
 */
export class ActivityRequestsExport extends UseCase<
  Readonly<Record<string, unknown>>,
  ExportFile,
  QueueExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-requests-export',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('ActivityRequestsExport');

  constructor(
    gate: UseCaseGate,
    private readonly deps: QueueExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Readonly<Record<string, unknown>>,
  ): Promise<Result<ExportFile, QueueExportFailure>> {
    const result = await exportQueue(this.deps, context, input ?? {});
    this.#logger.log({
      msg: 'sellers.activity-requests-export',
      code: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
