import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { readTranslationCatalogue, type TranslationCatalogueView } from '../translations-flow';

/**
 * `languages.read-mail-catalogue`: the same Reviewed texts of a Published language that
 * `read-translation-catalogue` serves, for the system actor (buyer mail is sent by a worker, phase
 * 9; FE-20261206-language-catalogue-system-actor). Rule `system`. Null for the default language, a
 * language that is not Published, or a store that cannot be read: the mail is then in English.
 */
export class ReadMailCatalogue extends UseCase<
  { readonly language?: unknown },
  TranslationCatalogueView | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-mail-catalogue',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly language?: unknown },
  ): Promise<Result<TranslationCatalogueView | null, never>> {
    return ok(await readTranslationCatalogue(this.deps, context, input ?? {}));
  }
}
