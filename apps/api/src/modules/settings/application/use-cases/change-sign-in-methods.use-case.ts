import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SIGN_IN_METHODS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_SIGN_IN_METHODS_STEP_UP } from '../../contracts/step-up';
import { SIGN_IN_METHOD_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each provider's switch at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-sign-in-methods`: an admin holding the protected key switches buyer sign-in
 * providers on or off, every changed switch with the version they saw, all or nothing. Refused in
 * acting-as; every change spends a fresh two-step code in the unit
 * (`settings.sign-in-methods.change`), is audited and, where the Market reviews the area,
 * reviewed. The email ways have no switch.
 */
export class ChangeSignInMethods extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-sign-in-methods',
    rule: { kind: 'permissions', allOf: [SETTINGS_SIGN_IN_METHODS_MANAGE.key] },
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
    return changeSettings(this.deps, context, SIGN_IN_METHOD_CODES, input ?? {}, {
      action: SETTINGS_SIGN_IN_METHODS_STEP_UP,
    });
  }
}
