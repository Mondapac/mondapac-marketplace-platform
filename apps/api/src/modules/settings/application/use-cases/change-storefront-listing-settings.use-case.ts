import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_STOREFRONT_LISTING_MANAGE } from '../../contracts/permissions';
import { STOREFRONT_LISTING_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Product listings code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-storefront-listing-settings` (lazy load phase 1): an admin holding the protected
 * key saves the Product listings tab, every changed setting with the version they saw, all or
 * nothing. Sizes outside their bounds or not a multiple of 12 are refused by the definitions.
 * Refused in acting-as, audited per setting and reviewed where the Market reviews the area.
 */
export class ChangeStorefrontListingSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-storefront-listing-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_STOREFRONT_LISTING_MANAGE.key] },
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
    return changeSettings(this.deps, context, STOREFRONT_LISTING_CODES, input ?? {});
  }
}
