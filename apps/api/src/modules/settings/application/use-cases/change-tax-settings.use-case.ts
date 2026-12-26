import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_TAX_MANAGE } from '../../contracts/permissions';
import { TAX_PAGE_CODES } from '../../domain/definitions';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';
import { taxDefaultOf, thresholdIssues, type TaxSettingsDependencies } from '../tax-settings';

interface Input {
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-tax-settings`: an admin saves the seller warning threshold, its percentage and the
 * report period, all or nothing, from the versions they saw. Refused in acting-as, audited, and
 * reviewed where the Market reviews the area. The two tax controls are not part of it: they need a
 * proposal and a two-step code (`settings.propose-tax-setting`).
 */
export class ChangeTaxSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-tax-settings',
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
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    const facts = this.deps.factsOf(context);
    return changeSettings(
      this.deps.settings,
      context,
      TAX_PAGE_CODES,
      input ?? {},
      undefined,
      (values) => thresholdIssues(values, facts.currency),
      'tax',
      taxDefaultOf(facts),
    );
  }
}
