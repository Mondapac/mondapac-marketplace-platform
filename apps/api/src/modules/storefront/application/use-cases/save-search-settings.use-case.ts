import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEARCH_SETTINGS_MANAGE } from '../../contracts/permissions';
import {
  saveSearchSettings,
  type SearchSettingsAdminView,
  type SearchSettingsFailure,
} from '../search-settings/search-settings-flow';
import type { SearchSettingsDependencies } from '../storefront-dependencies';

/** `storefront.save-search-settings`: An admin saves the site search settings; buyers see them at once. Key `storefront.search-settings.manage`. Insert-only versions: a stale `expectedVersion` is a conflict. Audited. */
export class SaveStorefrontSearchSettings extends UseCase<
  unknown,
  SearchSettingsAdminView,
  SearchSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-search-settings',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEARCH_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SearchSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveSearchSettings(this.deps, context, input);
  }
}
