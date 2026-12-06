import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { readTranslationCatalogue, type TranslationCatalogueView } from '../translations-flow';

export type { TranslationCatalogueView } from '../translations-flow';

/** `languages.read-translation-catalogue`: the Reviewed texts of a Published language of the Market with the catalogue version, for the buyer site and for mail. Answers null for the default language, or a language that is not Published (the buyer sees the default language). Rule `anonymous`: published texts are no secret. */
export class ReadTranslationCatalogue extends UseCase<
  { readonly language?: unknown },
  TranslationCatalogueView | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-translation-catalogue',
    rule: { kind: 'anonymous' },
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
