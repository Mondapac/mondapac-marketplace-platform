import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_STOREFRONT_LISTING_VIEW } from '../../contracts/permissions';
import { STOREFRONT_LISTING_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/**
 * `settings.view-storefront-listing-settings` (lazy load phase 1): an admin reads the Product listings
 * tab (loading style, products per load, automatic loads, page cap) with their versions.
 */
export class ViewStorefrontListingSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-storefront-listing-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_STOREFRONT_LISTING_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, STOREFRONT_LISTING_CODES);
  }
}
