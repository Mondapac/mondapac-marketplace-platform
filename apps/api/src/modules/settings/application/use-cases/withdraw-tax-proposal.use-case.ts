import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_TAX_MANAGE } from '../../contracts/permissions';
import type { TaxSettingProposal } from '../ports/tax-setting-proposal.repository';
import {
  withdrawTaxProposal,
  type TaxSettingFailure,
  type TaxSettingsDependencies,
} from '../tax-settings';

type Failure = TaxSettingFailure;

/** `settings.withdraw-tax-proposal`: closes an open proposal; one admin is enough. */
export class WithdrawTaxProposal extends UseCase<
  { readonly proposalId?: unknown },
  Pick<TaxSettingProposal, 'id'>,
  Failure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.withdraw-tax-proposal',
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
    return withdrawTaxProposal(this.deps, context, input ?? {});
  }
}
