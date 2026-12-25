import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import {
  removeTranslatorScope,
  type TranslatorScopeDependencies,
  type TranslatorScopeFailure,
} from '../translator-scope-flow';

/** `languages.remove-translator-scope`: an admin takes an account's scope away. An account with the translation permissions alone can then translate nothing. Audited; refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class RemoveTranslatorScope extends UseCase<
  { readonly accountId?: unknown; readonly expectedVersion?: unknown },
  { readonly removed: true },
  TranslatorScopeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.remove-translator-scope',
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
    input: { readonly accountId?: unknown; readonly expectedVersion?: unknown },
  ): Promise<Result<{ readonly removed: true }, TranslatorScopeFailure>> {
    return removeTranslatorScope(this.deps, context, input ?? {});
  }
}
