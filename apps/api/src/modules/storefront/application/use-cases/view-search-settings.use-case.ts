import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEARCH_SETTINGS_VIEW } from '../../contracts/permissions';
import {
  viewSearchSettings,
  type SearchSettingsAdminView,
  type SearchSettingsFailure,
} from '../search-settings/search-settings-flow';
import type { SearchSettingsDependencies } from '../storefront-dependencies';

export type { SearchSettingsAdminView } from '../search-settings/search-settings-flow';

/** `storefront.view-search-settings`: the site search settings for Settings › Storefront › Site search, with the site's categories and blocked-word warnings. Key `storefront.search-settings.view`. */
export class ViewStorefrontSearchSettings extends UseCase<
  void,
  SearchSettingsAdminView,
  SearchSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-search-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEARCH_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SearchSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSearchSettings(this.deps, context);
  }
}
