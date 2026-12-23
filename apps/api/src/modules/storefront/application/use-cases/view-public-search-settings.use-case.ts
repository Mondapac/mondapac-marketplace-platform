import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewPublicSearchSettings,
  type PublicSearchSettingsView,
  type SearchSettingsFailure,
} from '../search-settings/search-settings-flow';
import type { SearchSettingsDependencies } from '../storefront-dependencies';

/** `storefront.view-public-search-settings`: what the buyer site's search shows, with no session: the popular words and the live categories among the chosen ones; nothing else. */
export class ViewPublicStorefrontSearchSettings extends UseCase<
  { readonly language?: unknown },
  PublicSearchSettingsView,
  SearchSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-search-settings',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SearchSettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly language?: unknown }) {
    return viewPublicSearchSettings(this.deps, context, input);
  }
}
