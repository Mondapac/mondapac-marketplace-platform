import { ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SELLER_SIGN_UP_VIEW } from '../../contracts/permissions';
import { acceptedValue, findDefinition } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import type { SellerSignUpPage } from '../seller-sign-up-switch';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/**
 * `settings.view-seller-sign-up-setting`: an admin reads whether the Market takes new sellers,
 * within how many business days it answers an application and whether it asks its business register.
 */
export class ViewSellerSignUpSetting extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-seller-sign-up-setting',
    rule: { kind: 'permissions', allOf: [SETTINGS_SELLER_SIGN_UP_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly page: SellerSignUpPage,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly SettingView[], SettingsFailure>> {
    const read = await viewSettings(
      this.deps,
      context,
      this.page.codesOf(context),
      this.page.defaultOf(context),
    );
    if (!read.ok) return read;
    // A stored value the definition does not allow is never acted on: show the safe one, so an
    // admin can save over it.
    return ok(
      read.value.map((row) => {
        const definition = findDefinition(row.code)!;
        return { ...row, value: acceptedValue(definition, row.value) ?? definition.safeValue };
      }),
    );
  }
}
