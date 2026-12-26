import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_TAX_MANAGE } from '../../contracts/permissions';
import {
  proposeTaxSetting,
  type ProposedTaxSetting,
  type ProposeInput,
  type TaxSettingFailure,
  type TaxSettingsDependencies,
} from '../tax-settings';

type Failure = TaxSettingFailure;

/** `settings.propose-tax-setting`: a new value for a tax control, with a reason. Nothing changes until it is approved; the answer names what the two-step code is asked for. */
export class ProposeTaxSetting extends UseCase<ProposeInput, ProposedTaxSetting, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.propose-tax-setting',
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
    input: ProposeInput,
  ): Promise<Result<ProposedTaxSetting, Failure>> {
    return proposeTaxSetting(this.deps, context, input ?? {});
  }
}
