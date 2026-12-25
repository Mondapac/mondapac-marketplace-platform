import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import type { LanguagesFailure } from '../languages-flow';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { viewLanguageSurfaces, type LanguageSurfacesView } from '../panel-languages-flow';

export type { LanguageSurfacesView } from '../panel-languages-flow';

/** `languages.view-language-surfaces`: every language the Market has added with its state and the checks left on the site, the seller panel and the admin panel (ADR-0068 decision 4). Rule `permissions [languages.language.view]`. */
export class ViewLanguageSurfaces extends UseCase<
  Record<string, never>,
  LanguageSurfacesView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-language-surfaces',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<LanguageSurfacesView, LanguagesFailure>> {
    return viewLanguageSurfaces(this.deps, context);
  }
}
