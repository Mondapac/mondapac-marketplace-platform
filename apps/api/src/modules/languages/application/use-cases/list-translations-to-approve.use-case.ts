import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  listTranslations,
  type ListTranslationsInput,
  type TranslationListView,
  type TranslationsFailure,
} from '../translations-flow';

/** `languages.list-translations-to-approve`: the same list, fixed to the texts that wait for a second person, for an approver who does not edit. Rule `permissions [languages.translation.approve]`. */
export class ListTranslationsToApprove extends UseCase<
  ListTranslationsInput,
  TranslationListView,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.list-translations-to-approve',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListTranslationsInput,
  ): Promise<Result<TranslationListView, TranslationsFailure>> {
    return listTranslations(this.deps, context, { ...(input ?? {}), status: undefined }, [
      'needs-approval',
    ]);
  }
}
