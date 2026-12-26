import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import {
  exportOwnAmounts,
  type OwnAmountInput,
  type OwnAmountDependencies,
} from '../own-amount-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';

/** `promotions.export-own-amounts`: that list as a CSV or XLSX file. */
export class ExportOwnAmounts extends UseCase<OwnAmountInput, ExportFile, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-own-amounts',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAmountDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: OwnAmountInput,
  ): Promise<Result<ExportFile, PromotionListFailure>> {
    return exportOwnAmounts(this.deps, context, input);
  }
}
