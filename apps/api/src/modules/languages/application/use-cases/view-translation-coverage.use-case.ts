import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  viewTranslationCoverage,
  type LanguageCoverageView,
  type TranslationsFailure,
} from '../translations-flow';

export type { LanguageCoverageView } from '../translations-flow';

/** `languages.view-translation-coverage`: for every language the Market has added, how many keys are Reviewed, wait for approval, are Draft, Changed or Missing, and the whole percent Reviewed (Settings › Languages). Rule `permissions [languages.language.view]`. */
export class ViewTranslationCoverage extends UseCase<
  Record<string, never>,
  readonly LanguageCoverageView[],
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-translation-coverage',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<readonly LanguageCoverageView[], TranslationsFailure>> {
    return viewTranslationCoverage(this.deps, context);
  }
}
