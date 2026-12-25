import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import type { MarketLanguageHistoryEntry } from '../ports/market-language.repository';
import type { LanguagesDependencies } from '../languages-dependencies';
import { viewLanguageHistory, type LanguagesFailure } from '../languages-flow';

export type { MarketLanguageHistoryEntry } from '../ports/market-language.repository';

/** `languages.view-language-history`: the newest changes (at most 100) of one language of the Market on one surface (the site unless one is named), removed Drafts included, with the turn-off reasons. Rule `permissions [languages.language.view]`. */
export class ViewLanguageHistory extends UseCase<
  { readonly language?: unknown; readonly surface?: unknown },
  readonly MarketLanguageHistoryEntry[],
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-language-history',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly surface?: unknown },
  ): Promise<Result<readonly MarketLanguageHistoryEntry[], LanguagesFailure>> {
    return viewLanguageHistory(this.deps, context, input ?? {});
  }
}
