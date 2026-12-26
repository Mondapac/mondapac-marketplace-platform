import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_TAX_MANAGE } from '../../contracts/permissions';
import type { TaxSettingProposal } from '../ports/tax-setting-proposal.repository';
import {
  approveTaxProposal,
  type TaxSettingFailure,
  type TaxSettingsDependencies,
} from '../tax-settings';

type Failure = TaxSettingFailure;

/** `settings.approve-tax-proposal`: puts a proposed tax control in force with the two-step code given for it (`settings.tax-control.change`). While a second admin is required the proposer cannot; refused in acting-as. */
export class ApproveTaxProposal extends UseCase<
  { readonly proposalId?: unknown },
  Pick<TaxSettingProposal, 'id'>,
  Failure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.approve-tax-proposal',
    rule: { kind: 'permissions', allOf: [SETTINGS_TAX_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly proposalId?: unknown },
  ): Promise<Result<Pick<TaxSettingProposal, 'id'>, Failure>> {
    return approveTaxProposal(this.deps, context, input ?? {});
  }
}
