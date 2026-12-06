import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import type { MarketLanguagesView } from '../languages-flow';
import type { LanguagesDependencies } from '../languages-dependencies';
import { viewMarketLanguages, type LanguagesFailure } from '../languages-flow';

export type {
  AddableLanguageView,
  LanguageChangeView,
  MarketLanguagesView,
  MarketLanguageView,
} from '../languages-flow';

/** `languages.view-market-languages`: the Market's buyer languages for Settings › Languages: the default language (always Published), every added one with its state and version, and the registry languages still addable. Rule `permissions [languages.language.view]`. */
export class ViewMarketLanguages extends UseCase<
  Record<string, never>,
  MarketLanguagesView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-market-languages',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MarketLanguagesView, LanguagesFailure>> {
    return viewMarketLanguages(this.deps, context);
  }
}
