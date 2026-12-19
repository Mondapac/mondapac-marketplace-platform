import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_BUSINESS_DETAILS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_BUSINESS_DETAILS_STEP_UP } from '../../contracts/step-up';
import { BUSINESS_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Business details code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-business-details` (footer management phase 4): an admin holding the protected
 * key saves the Business details page, every changed field with the version they saw, all or
 * nothing. Names and address lines are plain trimmed text within their length, the ABN eleven
 * digits with valid check digits, the postcode 3 to 10 letters or digits and the country an ISO
 * code in capitals (the definitions refuse anything else; `none` clears a field). Refused in
 * acting-as; every change spends a fresh two-step code in the unit
 * (`settings.business-details.change`, Hassan PR 1930), is audited per field (set or not set,
 * never the text) and reviewed where the Market reviews the area.
 */
export class ChangeBusinessDetails extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-business-details',
    rule: { kind: 'permissions', allOf: [SETTINGS_BUSINESS_DETAILS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(this.deps, context, BUSINESS_CODES, input ?? {}, {
      action: SETTINGS_BUSINESS_DETAILS_STEP_UP,
    });
  }
}
