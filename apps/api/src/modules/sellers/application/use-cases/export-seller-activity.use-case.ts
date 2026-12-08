import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { SELLERS_SELLER_ACTIVITY_VIEW } from '../../contracts/permissions';
import {
  exportSellerActivity,
  type SellerActivityDependencies,
  type SellerActivityExportFailure,
} from '../seller-activity-flow';

type Input = Readonly<Record<string, unknown>>;

/**
 * `sellers.export-seller-activity` (seller page v2, phase 9): an admin downloads one seller's
 * Activity as CSV or XLSX under the tab's protected key. Audited as
 * `sellers.seller-activity.exported` (format, selection, row count) before the file is built.
 */
export class ExportSellerActivity extends UseCase<Input, ExportFile, SellerActivityExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.export-seller-activity',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('ExportSellerActivity');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ExportFile, SellerActivityExportFailure>> {
    const result = await exportSellerActivity(this.deps, context, input ?? {});
    this.#logger.log({
      msg: 'sellers.export-seller-activity',
      code: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
