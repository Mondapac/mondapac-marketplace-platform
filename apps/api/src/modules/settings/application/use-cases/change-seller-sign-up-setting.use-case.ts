import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SELLER_SIGN_UP_MANAGE } from '../../contracts/permissions';
import { SETTINGS_SELLER_SIGN_UP_STEP_UP } from '../../contracts/step-up';
import type { SettingsDependencies } from '../settings-dependencies';
import type { SellerSignUpPage } from '../seller-sign-up-switch';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-seller-sign-up-setting`: an admin opens or closes seller sign-up, sets within
 * how many business days an application is answered, or switches the business register lookups, from the
 * version they saw. Refused in acting-as; every change spends a fresh two-step code in the unit
 * (`settings.seller-sign-up.change`), is audited and reviewed where the Market reviews the area.
 */
export class ChangeSellerSignUpSetting extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-seller-sign-up-setting',
    rule: { kind: 'permissions', allOf: [SETTINGS_SELLER_SIGN_UP_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly page: SellerSignUpPage,
    /** After a save: this server uses it at once, the others within their refresh time. */
    private readonly followed: (market: MarketContext) => Promise<void>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    const result = await changeSettings(
      this.deps,
      context,
      this.page.codesOf(context),
      input ?? {},
      { action: SETTINGS_SELLER_SIGN_UP_STEP_UP },
      undefined,
      undefined,
      this.page.defaultOf(context),
    );
    if (result.ok) await this.followed(context.market);
    return result;
  }
}
