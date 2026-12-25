import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { TranslatorScopeRecord } from '../ports/translator-scope.repository';
import {
  setTranslatorScope,
  type SetTranslatorScopeInput,
  type TranslatorScopeDependencies,
  type TranslatorScopeFailure,
} from '../translator-scope-flow';

/** `languages.set-translator-scope`: an admin limits an account to languages and surfaces; every use case that shows or writes a translation asks it. Nobody sets their own. Audited; refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class SetTranslatorScope extends UseCase<
  SetTranslatorScopeInput,
  TranslatorScopeRecord,
  TranslatorScopeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.set-translator-scope',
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
    input: SetTranslatorScopeInput,
  ): Promise<Result<TranslatorScopeRecord, TranslatorScopeFailure>> {
    return setTranslatorScope(this.deps, context, input ?? {});
  }
}
