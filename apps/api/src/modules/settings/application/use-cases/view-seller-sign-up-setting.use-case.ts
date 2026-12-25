import { ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SELLER_SIGN_UP_VIEW } from '../../contracts/permissions';
import { acceptedValue, findDefinition, SELLER_SIGN_UP_CODE } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  viewSettings,
  type DefaultOf,
  type SettingsFailure,
  type SettingView,
} from '../settings-flow';

/** `settings.view-seller-sign-up-setting`: an admin reads whether the Market takes new sellers. */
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
    private readonly defaultOf: (context: CallContext) => DefaultOf,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly SettingView[], SettingsFailure>> {
    const read = await viewSettings(
      this.deps,
      context,
      [SELLER_SIGN_UP_CODE],
      this.defaultOf(context),
    );
    if (!read.ok) return read;
    // A stored value the definition does not allow is enforced as closed: show that, so an admin can
    // save over it.
    const definition = findDefinition(SELLER_SIGN_UP_CODE)!;
    return ok(
      read.value.map((row) => ({
        ...row,
        value: acceptedValue(definition, row.value) ?? definition.safeValue,
      })),
    );
  }
}
