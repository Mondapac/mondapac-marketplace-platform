import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { TranslatorScopeRecord } from '../ports/translator-scope.repository';
import {
  listTranslatorScopes,
  type TranslatorScopeDependencies,
  type TranslatorScopeFailure,
} from '../translator-scope-flow';

export type { TranslatorScopeRecord } from '../ports/translator-scope.repository';

/** `languages.list-translator-scopes`: the accounts limited to some languages and surfaces. Rule `permissions [languages.language.manage]` (protected). */
export class ListTranslatorScopes extends UseCase<
  Record<string, never>,
  readonly TranslatorScopeRecord[],
  TranslatorScopeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translator-scopes',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslatorScopeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<readonly TranslatorScopeRecord[], TranslatorScopeFailure>> {
    return listTranslatorScopes(this.deps, context);
  }
}
