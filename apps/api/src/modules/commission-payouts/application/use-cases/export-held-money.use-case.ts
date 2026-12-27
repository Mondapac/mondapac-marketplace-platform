import type { CallContext } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import {
  type HeldMoneyDependencies,
  type HeldMoneyExportFailure,
  exportHeldMoney,
} from '../held-money-flow';

/**
 * `commission-payouts.export-held-money`: the Held money list as a CSV or XLSX file (its only bulk
 * action: a hold is released one at a time). Same key as the list; audited.
 */
export class ExportHeldMoney extends UseCase<
  Readonly<Record<string, unknown>>,
  ExportFile,
  HeldMoneyExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.export-held-money',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: HeldMoneyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Readonly<Record<string, unknown>>) {
    return exportHeldMoney(this.deps, context, input);
  }
}
