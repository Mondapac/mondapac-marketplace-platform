import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { COMMISSION_PAYOUTS_MONEY_CHECK_VIEW } from '../../contracts/permissions';
import {
  exportMoneyDifferences,
  type AdminMoneyCheckDependencies,
  type MoneyDifferenceExportFailure,
  type MoneyDifferenceExportInput,
} from '../admin-money-check-flow';

/**
 * `commission-payouts.export-money-differences`: the differences of that list as a CSV or XLSX file.
 */
export class ExportMoneyDifferences extends UseCase<
  MoneyDifferenceExportInput,
  ExportFile,
  MoneyDifferenceExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.export-money-differences',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminMoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MoneyDifferenceExportInput) {
    return exportMoneyDifferences(this.deps, context, input);
  }
}
